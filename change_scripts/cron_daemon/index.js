require("dotenv").config();
const cron = require("node-cron");
const http = require("http");
const https = require("https");
const { URL } = require("url");
const { db } = require("./db");
const { autoCompleteExpiredAssignments } = require("./jobs/assignmentAutoComplete");
const { generateDailyTimeLogs } = require("./jobs/timeLogGenerator");
const { processExpiryEmailReminders } = require("./jobs/expiryEmailReminders");
const { autoStartDueMaintenances } = require("./jobs/maintenanceAutoStart");
const {
    getMinuteWindowBoundary,
    zonedLocalNoon,
    buildDueWindows,
    collapseWindows,
    retryDelayMs,
    isInBackoff,
    orderJobs,
} = require("./schedule-utils");

const CRON_SCHEDULE = process.env.CRON_SCHEDULE || "* * * * *";
const LOG_SYNC_SCHEDULE = process.env.LOG_SYNC_SCHEDULE || "10 2 * * *"; // 02:10 daily
const CRON_SECRET = process.env.CRON_SECRET;
const APP_URL = process.env.APP_URL || "http://localhost:3011";

console.log("==================================================");
console.log("  RentERP Standalone Cron Execution Daemon (V2)   ");
console.log("  Mode: Decoupled Scheduler, HTTP Logs & Sync     ");
console.log(`  Default Cron Schedule: ${CRON_SCHEDULE}`);
console.log(`  Target Next.js Instance: ${APP_URL}`);
console.log("==================================================");

// Mapping of job keys from Next.js config to local database job functions
const JOB_EXECUTORS = {
    daily_time_logs: async ({ windowStart, timezone }) => {
        // Generate for the business-timezone calendar day of this window (not the host's
        // idea of "UTC date of the instant"), so each missed day in a catch-up is correct.
        const result = await generateDailyTimeLogs(zonedLocalNoon(windowStart, timezone));
        const failed = Number(result?.failed || 0);
        if (failed > 0) {
            // The batch finished (one bad assignment no longer aborts the rest); surface the
            // failure so the window is retried with backoff. Generation is idempotent per
            // block/day so the retry only fills what is still missing.
            throw new Error(`${failed} assignment(s) failed during time log generation (created ${Number(result?.created || 0)})`);
        }
        return {
            successCount: Number(result?.created || 0),
            failedCount: 0,
            processedTenants: 1
        };
    },
    assignment_auto_complete: async ({ now, timezone }) => {
        // Use the real wall-clock time, not windowEnd (the end of this job's scheduling
        // window) — windowEnd is up to frequencyMinutes ahead of the actual moment this runs,
        // which was causing assignments to be marked COMPLETED (and maintenances started)
        // early, before their endDate/startDate had actually arrived.
        const result = await autoCompleteExpiredAssignments({ now, timezone });
        return {
            successCount: Number(result?.completed || 0),
            failedCount: 0,
            processedTenants: 1
        };
    },
    expiry_email_reminders: async ({ windowStart, timezone }) => {
        const result = await processExpiryEmailReminders({ windowStart, timezone });
        const success = String(result?.reason || "Success").toLowerCase().includes("success") || result?.processed !== false;
        return {
            successCount: success ? 1 : 0,
            failedCount: success ? 0 : 1,
            processedTenants: 1
        };
    },
    maintenance_auto_start: async ({ now }) => {
        const result = await autoStartDueMaintenances({ now });
        return {
            successCount: Number(result?.started || 0),
            failedCount: 0,
            processedTenants: 1
        };
    }
};

/**
 * Make a secure API request back to the Next.js control panel using core http/https modules
 */
function makeNextRequest(endpoint, method, body = null) {
    return new Promise((resolve, reject) => {
        const fullUrl = `${APP_URL}${endpoint}`;
        let parsedUrl;
        try {
            parsedUrl = new URL(fullUrl);
        } catch (err) {
            return reject(new Error(`Invalid APP_URL/endpoint format: ${fullUrl}`));
        }

        const requestModule = parsedUrl.protocol === "https:" ? https : http;
        const bodyData = body ? JSON.stringify(body) : null;

        const options = {
            method: method,
            hostname: parsedUrl.hostname,
            port: parsedUrl.port || (parsedUrl.protocol === "https:" ? 443 : 80),
            path: parsedUrl.pathname + parsedUrl.search,
            headers: {
                "Authorization": `Bearer ${CRON_SECRET}`,
                "Content-Type": "application/json"
            }
        };

        if (bodyData) {
            options.headers["Content-Length"] = Buffer.byteLength(bodyData);
        }

        const req = requestModule.request(options, (res) => {
            let data = "";
            res.on("data", (chunk) => {
                data += chunk;
            });
            res.on("end", () => {
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    try {
                        resolve(JSON.parse(data));
                    } catch (e) {
                        resolve(data);
                    }
                } else {
                    reject(new Error(`Next.js API request to ${endpoint} failed with status: ${res.statusCode}. Response: ${data}`));
                }
            });
        });

        req.on("error", (err) => {
            reject(err);
        });

        if (bodyData) {
            req.write(bodyData);
        }
        req.end();
    });
}

/* -------------- Scheduler V2 Engine Helpers -------------- */

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// Races the executor against a timer so a hung job (e.g. an SMTP transport blocked on a network
// handshake) can't stall the whole cron cycle forever — configured per-job via timeoutSeconds.
async function runWithTimeout(fn, timeoutSeconds) {
    if (!timeoutSeconds || timeoutSeconds <= 0) return fn();
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Job timed out after ${timeoutSeconds}s`)), timeoutSeconds * 1000);
    });
    try {
        return await Promise.race([fn(), timeout]);
    } finally {
        clearTimeout(timer);
    }
}

// Applies the per-job maxRetries/retryBackoffSeconds/timeoutSeconds config (stored via the
// Settings UI/API but previously never consulted here) around a single job-window execution.
async function runJobWithRetry(job, args) {
    const executor = JOB_EXECUTORS[job.jobKey];
    if (!executor) {
        throw new Error(`No local executor found in RENT_CRON for job key: ${job.jobKey}`);
    }
    const maxRetries = Math.max(0, Number(job.maxRetries || 0));
    const backoffSeconds = Math.max(0, Number(job.retryBackoffSeconds || 0));
    const timeoutSeconds = Number(job.timeoutSeconds || 0);

    let lastError;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            return await runWithTimeout(() => executor(args), timeoutSeconds);
        } catch (err) {
            lastError = err;
            if (attempt < maxRetries) {
                console.warn(
                    `[${new Date().toISOString()}] [Job Retry] "${job.jobKey}" attempt ${attempt + 1}/${maxRetries + 1} ` +
                    `failed: ${err.message || err}. Retrying in ${backoffSeconds}s...`
                );
                if (backoffSeconds > 0) await sleep(backoffSeconds * 1000);
            }
        }
    }
    throw lastError;
}

/* -------------- Core Execution Loop -------------- */

let isRunningCycle = false;
let lastAttemptedUpdateMinute = null;
// Per-job run bookkeeping: { [jobKey]: { lastWindowStart, lastSuccessAt, failures, lastAttemptAt,
// nextRetryAt, lastError } }. Persisted to the control panel's state.json (under `jobRuns`) so a
// daemon restart keeps its backoff / catch-up position; this in-memory copy is authoritative
// while running (seeded from the first sync).
let jobRuns = null;

async function executeCronCycle(isStartup = false) {
    if (isRunningCycle) {
        console.log(`[${new Date().toISOString()}] [Cron Daemon] Cycle skipped: Previous execution is still active.`);
        return;
    }
    isRunningCycle = true;

    try {
        // 1. Sync current configs and state from Next.js
        console.log(`[${new Date().toISOString()}] [Cron Daemon] Syncing configurations from Next.js...`);
        const syncData = await makeNextRequest("/api/settings/cron/sync", "GET");
        const { cronSettings, jobs, state } = syncData || {};

        if (!cronSettings) {
            throw new Error("Failed to parse settings from Next.js sync response");
        }

        const isEnabled = isStartup ? true : !!cronSettings.isEnabled;
        const timezone = cronSettings.timezone || "UTC";

        if (!isEnabled) {
            console.log(`[${new Date().toISOString()}] [Cron Daemon] Scheduler disabled in Next.js panel. Skipping cycle.`);
            isRunningCycle = false;
            return;
        }

        const now = new Date();
        const nowMinute = getMinuteWindowBoundary(now);

        // 2. Check if a manual run was requested, or if any standard cron windows are due
        const manualRequested = state?.manualTriggerRequested === true;
        let shouldRun = manualRequested;
        let dueJobsAndWindows = [];

        if (jobRuns === null) jobRuns = { ...(state?.jobRuns || {}) };

        for (const job of jobs || []) {
            if (!job.isEnabled) continue;
            const jobRun = jobRuns[job.jobKey] || null;
            // A failed job waits out its backoff instead of being re-run every 10s poll.
            // A manual "Run Now" bypasses it.
            if (!manualRequested && isInBackoff(jobRun, now)) continue;
            let windows = collapseWindows(job, buildDueWindows(job, state, nowMinute, timezone, jobRun), timezone);
            // A manual "Run Now" request must actually force something to run — otherwise it
            // silently no-ops (and still logs a "successful" run with 0 job windows) whenever no
            // job's normal schedule happens to be due at that exact minute.
            if (windows.length === 0 && manualRequested) {
                const frequency = Math.max(1, Number(job.frequencyMinutes || 1440));
                windows = [{
                    windowStart: new Date(nowMinute),
                    windowEnd: new Date(nowMinute.getTime() + frequency * 60 * 1000 - 1),
                }];
            }
            if (windows.length > 0) {
                dueJobsAndWindows.push({ job, windows });
                shouldRun = true;
            }
        }
        // daily_time_logs must run before assignment_auto_complete (see orderJobs).
        dueJobsAndWindows = orderJobs(dueJobsAndWindows);

        if (!shouldRun) {
            console.log(`[${new Date().toISOString()}] [Cron Daemon] Idle cycle. No due windows or manual trigger.`);
            
            // Periodically update lastAttemptedRunAt (once per minute) to let the control panel know we are alive
            const nowMinuteStr = nowMinute.toISOString();
            if (lastAttemptedUpdateMinute !== nowMinuteStr) {
                lastAttemptedUpdateMinute = nowMinuteStr;
                await makeNextRequest("/api/settings/cron/log", "POST", {
                    stateUpdate: {
                        lastAttemptedRunAt: new Date().toISOString()
                    }
                }).catch(err => console.error("[Cron Daemon] Heartbeat update failed:", err.message));
            }

            isRunningCycle = false;
            return;
        }

        const triggerSource = manualRequested ? (state.manualTriggerSource || "manual") : "internal";
        const cronRunId = nowMinute.toISOString();
        const runKey = `v2:${cronRunId}`;
        const hostInstance = `${process.env.HOSTNAME || "standalone-cron"}:${process.pid}`;

        console.log(`\n[${new Date().toISOString()}] [Cron Daemon] Starting V2 Execution Cycle (${triggerSource})...`);

        // Send CRON_V2_STARTED log and update the attempt state immediately
        const startLog = {
            action: "CRON_V2_STARTED",
            cronRunId,
            runKey,
            triggerSource,
            hostInstance,
            startedAt: new Date().toISOString(),
        };

        const stateUpdatePatch = {
            lastAttemptedRunAt: new Date().toISOString(),
        };
        if (manualRequested) {
            stateUpdatePatch.manualTriggerRequested = false;
            stateUpdatePatch.manualTriggerSource = null;
        }

        await makeNextRequest("/api/settings/cron/log", "POST", {
            logs: [startLog],
            stateUpdate: stateUpdatePatch
        });

        let totalJobWindows = 0;
        let totalFailedTenantRuns = 0;

        // 3. Execute each due job
        const failedJobKeys = new Set();
        for (const { job, windows } of dueJobsAndWindows) {
            // Don't complete assignments while the time-log generator is failing/backing off:
            // completion stops blocks and drops them out of generation, so the last day's log
            // would be lost for good. Wait until the generator has caught up.
            if (job.jobKey === "assignment_auto_complete") {
                const gen = jobRuns.daily_time_logs;
                if (failedJobKeys.has("daily_time_logs") || isInBackoff(gen, new Date())) {
                    console.warn(`[${new Date().toISOString()}] [Job Skip] "${job.jobKey}" deferred: daily_time_logs is failing/backing off.`);
                    continue;
                }
            }
            for (const window of windows) {
                totalJobWindows += 1;
                const jobRunId = `${job.jobKey}:${window.windowStart.toISOString()}`;

                console.log(`[${new Date().toISOString()}] [Job Start] Running "${job.name || job.jobKey}" for window: ${window.windowStart.toISOString()} - ${window.windowEnd.toISOString()}`);

                // Send CRON_JOB_STARTED log
                await makeNextRequest("/api/settings/cron/log", "POST", {
                    logs: [{
                        action: "CRON_JOB_STARTED",
                        cronRunId,
                        jobRunId,
                        jobKey: job.jobKey,
                        windowStart: window.windowStart.toISOString(),
                        windowEnd: window.windowEnd.toISOString(),
                        tenantCount: 1,
                    }]
                });

                let ok = false;
                let errorMsg = null;
                let stats = { successCount: 0, failedCount: 1 };

                try {
                    stats = await runJobWithRetry(job, { windowStart: window.windowStart, windowEnd: window.windowEnd, now, timezone });
                    ok = true;
                } catch (err) {
                    console.error(`[${new Date().toISOString()}] [Job Fail] "${job.jobKey}" execution failed:`, err);
                    errorMsg = err.message || String(err);
                }

                // Advance (success) or back off (failure) this job's own bookkeeping.
                const prev = jobRuns[job.jobKey] || {};
                if (ok) {
                    jobRuns[job.jobKey] = {
                        lastWindowStart: window.windowStart.toISOString(),
                        lastSuccessAt: new Date().toISOString(),
                        lastAttemptAt: new Date().toISOString(),
                        failures: 0,
                        nextRetryAt: null,
                        lastError: null,
                    };
                } else {
                    const failures = Number(prev.failures || 0) + 1;
                    jobRuns[job.jobKey] = {
                        ...prev,
                        lastAttemptAt: new Date().toISOString(),
                        failures,
                        nextRetryAt: new Date(Date.now() + retryDelayMs(failures)).toISOString(),
                        lastError: errorMsg ? errorMsg.slice(0, 300) : null,
                    };
                    failedJobKeys.add(job.jobKey);
                    console.warn(`[${new Date().toISOString()}] [Job Backoff] "${job.jobKey}" failure #${failures}; next retry at ${jobRuns[job.jobKey].nextRetryAt}`);
                }

                // Send tenant status log and job window finished log (+ persist jobRuns)
                await makeNextRequest("/api/settings/cron/log", "POST", {
                    logs: [
                        {
                            action: ok ? "CRON_TENANT_SUCCESS" : "CRON_TENANT_FAILED",
                            cronRunId,
                            jobRunId,
                            jobKey: job.jobKey,
                            tenantId: 1,
                            subdomain: "standalone",
                            attempt: 1,
                            errorMessage: errorMsg ? errorMsg.slice(0, 1000) : null,
                        },
                        {
                            action: ok ? "CRON_JOB_FINISHED" : "CRON_JOB_FAILED",
                            cronRunId,
                            jobRunId,
                            jobKey: job.jobKey,
                            status: ok ? "success" : "failed",
                            processedTenants: 1,
                            successCount: stats.successCount,
                            failedCount: stats.failedCount,
                            windowStart: window.windowStart.toISOString(),
                            windowEnd: window.windowEnd.toISOString(),
                        }
                    ],
                    stateUpdate: { jobRuns }
                }).catch((err) => console.error("[Cron Daemon] Failed to persist job log/state:", err.message));

                if (!ok) {
                    totalFailedTenantRuns += 1;
                    // Keep catch-up ordered: don't run later windows past a failed one.
                    break;
                }
            }
        }

        const finalStatus = totalJobWindows === 0
            ? "success"
            : (totalFailedTenantRuns === 0
                ? "success"
                : (totalFailedTenantRuns >= totalJobWindows ? "failed" : "partial"));

        console.log(`[${new Date().toISOString()}] [Cron Daemon] Cycle completed with status: ${finalStatus}.\n`);

        // Send CRON_V2_FINISHED log and write final successful run state
        const finishedLog = {
            action: totalFailedTenantRuns > 0 ? "CRON_V2_FINISHED_PARTIAL" : "CRON_V2_FINISHED",
            cronRunId,
            runKey,
            status: finalStatus,
            totalJobWindows,
            failedTenantRuns: totalFailedTenantRuns,
            finishedAt: new Date().toISOString(),
        };

        const finalStatePatch = {
            lastRunStatus: finalStatus,
        };
        // Only advance the shared catch-up anchor on a fully-clean cycle. lastSuccessfulRunAt
        // anchors buildDueWindows' catch-up cursor for EVERY runOnMissedWindows job (not just the
        // one that failed) — advancing it on a "partial" cycle would let a genuinely failed job
        // (e.g. daily_time_logs erroring on every invocation) get silently skipped forever, since
        // the next cycle's cursor would start from a point that's already past its missed window.
        if (finalStatus === "success") {
            finalStatePatch.lastSuccessfulRunAt = new Date().toISOString();
        }

        await makeNextRequest("/api/settings/cron/log", "POST", {
            logs: [finishedLog],
            stateUpdate: finalStatePatch
        });

    } catch (error) {
        console.error(`[${new Date().toISOString()}] [Cron Daemon Failure] Critical error during scheduler tick:`, error);
    } finally {
        isRunningCycle = false;
    }
}

// Once a day, ask the main app to archive yesterday's (and any older,
// still-local) finalized audit/activity/cron log files to S3 and delete the
// local copy. The main app is the one with filesystem access to UPLOAD_PATH,
// so this daemon only ever triggers it over HTTP — it never touches log
// files directly. A no-op on the server side unless LOG_S3_SYNC=true there.
async function triggerLogS3Sync() {
    try {
        const result = await makeNextRequest("/api/settings/cron/sync-logs", "POST");
        if (result?.enabled === false) return;
        console.log(`[${new Date().toISOString()}] [Log S3 Sync] synced=${result.synced?.length || 0} failed=${result.failed?.length || 0} skippedToday=${result.skippedToday || 0}`);
        if (result.failed?.length) {
            console.error(`[${new Date().toISOString()}] [Log S3 Sync] Failures:`, result.failed);
        }
    } catch (err) {
        console.error(`[${new Date().toISOString()}] [Log S3 Sync] Request failed:`, err.message);
    }
}

// Run immediate diagnostic check on startup
console.log("Running startup diagnostic V2 sync and tick check...");
executeCronCycle(true);

// Register node-cron pattern
cron.schedule(CRON_SCHEDULE, () => {
    executeCronCycle(false);
});

cron.schedule(LOG_SYNC_SCHEDULE, () => {
    triggerLogS3Sync();
});

// Fast poll every 10 seconds to check for manual run requests
setInterval(() => {
    executeCronCycle(false);
}, 10000);
