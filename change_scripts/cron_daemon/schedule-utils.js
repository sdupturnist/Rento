// Pure scheduling helpers for the RENT_CRON daemon (no I/O, no side effects) so they can be
// unit-tested from the main repo's vitest suite (src/app/lib/cron-schedule.test.js).

const MINUTE = 60 * 1000;
// Longest outage the catch-up scan will look back over. Past this we only resume from here
// (the admin "generate missing logs" tool covers anything older).
const MAX_CATCHUP_DAYS = 62;
const MAX_CATCHUP_WINDOWS = 1440;
// Failed job: retry after 30s, 1m, 2m, 4m ... capped at 30 minutes. Never a hot loop.
const RETRY_BASE_MS = 30 * 1000;
const RETRY_MAX_MS = 30 * MINUTE;

// Execution order inside one cycle: a day's time logs must exist before the assignment that
// ends that day can be completed (completed assignments/STOPPED blocks no longer generate).
const JOB_ORDER = ["daily_time_logs", "assignment_auto_complete", "maintenance_auto_start", "expiry_email_reminders"];

function getMinuteWindowBoundary(date) {
    const d = new Date(date);
    d.setSeconds(0, 0);
    return d;
}

const _fmtCache = new Map();
function getFormatter(key, locale, options) {
    const k = `${key}|${options.timeZone}`;
    let f = _fmtCache.get(k);
    if (!f) {
        f = new Intl.DateTimeFormat(locale, options);
        _fmtCache.set(k, f);
    }
    return f;
}

function minuteOfDay(date, timezone = "UTC") {
    try {
        const parts = getFormatter("mod", "en-US", {
            timeZone: timezone,
            hour12: false,
            hour: "2-digit",
            minute: "2-digit",
        }).formatToParts(date);
        // hour12:false can yield "24" at midnight on some runtimes.
        const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0") % 24;
        const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
        return hour * 60 + minute;
    } catch {
        return date.getHours() * 60 + date.getMinutes();
    }
}

// Calendar date (YYYY-MM-DD) of an instant in the business timezone.
function zonedDateStr(date, timezone = "UTC") {
    const d = new Date(date);
    try {
        const parts = getFormatter("date", "en-CA", {
            timeZone: timezone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
        }).formatToParts(d);
        const get = (t) => parts.find((p) => p.type === t)?.value;
        return `${get("year")}-${get("month")}-${get("day")}`;
    } catch {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }
}

// A Date whose *host-local* calendar date equals the business-timezone calendar date of
// `date` (set to noon so DST / offset drift can't flip it). The generators read local
// getFullYear/getMonth/getDate, so this makes them tz-correct even if the host tz differs.
function zonedLocalNoon(date, timezone = "UTC") {
    const [y, m, d] = zonedDateStr(date, timezone).split("-").map(Number);
    return new Date(y, m - 1, d, 12, 0, 0, 0);
}

function isJobDueAt(job, date, timezone = "UTC") {
    const frequency = Math.max(1, Number(job.frequencyMinutes || 1440));
    const startMinute = Math.max(0, Math.min(1439, Number(job.startMinuteOfDay || 0)));
    const current = minuteOfDay(date, timezone);
    if (current < startMinute) return false;
    return ((current - startMinute) % frequency) === 0;
}

/**
 * Due windows for one job.
 *  - jobRun.lastWindowStart (ISO) = start of the last window that completed successfully for
 *    THIS job. Windows at/before it are never re-run (fixes the 10s poll re-running the same
 *    minute's window, and the shared global anchor re-running healthy jobs after another
 *    job failed).
 *  - runOnMissedWindows jobs catch up from that anchor (falling back to the global
 *    lastSuccessfulRunAt for the first run after upgrade), at most MAX_CATCHUP_DAYS back.
 */
function buildDueWindows(job, state, nowMinute, timezone = "UTC", jobRun = null) {
    const frequency = Math.max(1, Number(job.frequencyMinutes || 1440));
    const runOnMissedWindows = Boolean(job.runOnMissedWindows);
    const lastDone = jobRun?.lastWindowStart ? new Date(jobRun.lastWindowStart) : null;
    let cursor = new Date(nowMinute);

    if (runOnMissedWindows) {
        const anchorSrc = lastDone || (state?.lastSuccessfulRunAt ? new Date(state.lastSuccessfulRunAt) : null);
        if (anchorSrc && !Number.isNaN(anchorSrc.getTime())) {
            cursor = new Date(getMinuteWindowBoundary(anchorSrc).getTime() + MINUTE);
            const floor = new Date(nowMinute.getTime() - MAX_CATCHUP_DAYS * 1440 * MINUTE);
            if (cursor < floor) cursor = floor;
        }
    }

    if (cursor > nowMinute) return [];

    const windows = [];
    while (cursor <= nowMinute && windows.length < MAX_CATCHUP_WINDOWS) {
        if (isJobDueAt(job, cursor, timezone) && !(lastDone && cursor <= lastDone)) {
            windows.push({
                windowStart: new Date(cursor),
                windowEnd: new Date(cursor.getTime() + frequency * MINUTE - 1),
            });
        }
        cursor = new Date(cursor.getTime() + MINUTE);
    }
    return windows;
}

/**
 * Catch-up policy per job:
 *  - daily_time_logs: one window per business calendar day (each missed day is generated,
 *    oldest first; the generator is idempotent per block/day).
 *  - everything else (auto-complete, maintenance start, expiry emails) act on "now", so the
 *    only meaningful run is the latest window - running N missed windows would just repeat
 *    the work (and, for expiry, send N identical emails).
 */
function collapseWindows(job, windows, timezone = "UTC") {
    if (!windows || windows.length <= 1) return windows || [];
    if (job.jobKey === "daily_time_logs") {
        const seen = new Set();
        return windows.filter((w) => {
            const key = zonedDateStr(w.windowStart, timezone);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    }
    return [windows[windows.length - 1]];
}

function retryDelayMs(failures) {
    const n = Math.max(1, Number(failures) || 1);
    return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * Math.pow(2, n - 1));
}

function isInBackoff(jobRun, now) {
    if (!jobRun?.nextRetryAt) return false;
    return new Date(jobRun.nextRetryAt).getTime() > new Date(now).getTime();
}

function orderJobs(entries) {
    const rank = (e) => {
        const i = JOB_ORDER.indexOf(e.job.jobKey);
        return i === -1 ? JOB_ORDER.length : i;
    };
    return [...entries].sort((a, b) => rank(a) - rank(b));
}

module.exports = {
    MAX_CATCHUP_DAYS,
    MAX_CATCHUP_WINDOWS,
    JOB_ORDER,
    getMinuteWindowBoundary,
    minuteOfDay,
    zonedDateStr,
    zonedLocalNoon,
    isJobDueAt,
    buildDueWindows,
    collapseWindows,
    retryDelayMs,
    isInBackoff,
    orderJobs,
};
