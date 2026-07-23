/**
 * Archives finalized (past-day) local audit/activity/cron log files to S3
 * and deletes the local copy once the upload is verified — only the
 * actively-written current-day file is left on local disk afterward.
 *
 * Independent of STORAGE_DRIVER, which only controls attachment storage
 * (see src/app/lib/storage/). This always talks to S3 directly via the S3
 * adapter when LOG_S3_SYNC=true, using the same S3_* env vars either way —
 * so attachments can stay on local disk while logs still archive to S3, or
 * vice versa.
 *
 * Never touches today's file (still being appended to by file-logging.js),
 * and only deletes a local file after a HeadObject confirms the uploaded
 * object exists in S3 with a matching byte size.
 */

import fs from "fs/promises";
import path from "path";
import { getUploadRootDir } from "@/app/lib/file-storage";
import { LOG_SUBFOLDERS } from "@/app/lib/log-paths";
import { toLocalDateStr } from "@/app/lib/date-utils";

const DAY_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

// Recursively finds every directory that holds daily log files: the
// top-level audit_logs/ dir, any <entityType>/<id>/activity_logs/ dir, and
// cron_job_logs/runs/ (never cron_job_logs/ itself — state.json, jobs.json
// and the .lock/.runs-this-minute markers living there must never be touched).
async function findLogDayDirs(dir, out) {
    let entries;
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
        return;
    }
    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const full = path.join(dir, entry.name);
        if (entry.name === LOG_SUBFOLDERS.AUDIT || entry.name === LOG_SUBFOLDERS.ACTIVITY) {
            out.push(full);
        } else if (entry.name === LOG_SUBFOLDERS.CRON) {
            out.push(path.join(full, "runs"));
        } else {
            await findLogDayDirs(full, out);
        }
    }
}

function keyFromLocalPath(filePath) {
    return path.relative(getUploadRootDir(), filePath).split(path.sep).join("/");
}

/**
 * @param {object} [opts]
 * @param {boolean} [opts.dryRun] - Report what would sync without uploading/deleting anything.
 * @returns {Promise<{enabled: boolean, synced: object[], failed: object[], skippedToday: number}>}
 */
export async function syncFinalizedLogsToS3({ dryRun = false } = {}) {
    if ((process.env.LOG_S3_SYNC || "").trim().toLowerCase() !== "true") {
        return { enabled: false, synced: [], failed: [], skippedToday: 0 };
    }

    const { s3Adapter } = await import("@/app/lib/storage/adapter-s3");
    const todayIso = toLocalDateStr(new Date());

    const dayDirs = [];
    await findLogDayDirs(getUploadRootDir(), dayDirs);

    const synced = [];
    const failed = [];
    let skippedToday = 0;

    for (const dir of dayDirs) {
        let names;
        try {
            names = await fs.readdir(dir);
        } catch {
            continue;
        }

        for (const name of names) {
            const match = DAY_FILE_RE.exec(name);
            if (!match) continue;
            const dateIso = match[1];
            if (dateIso >= todayIso) {
                skippedToday += 1;
                continue;
            }

            const filePath = path.join(dir, name);
            const key = keyFromLocalPath(filePath);
            try {
                const buffer = await fs.readFile(filePath);

                if (dryRun) {
                    synced.push({ key, bytes: buffer.length, dryRun: true });
                    continue;
                }

                await s3Adapter.save({ key, buffer, contentType: "application/x-ndjson" });

                const remote = await s3Adapter.stat(key);
                if (!remote?.exists || Number(remote.size) !== buffer.length) {
                    throw new Error(
                        `upload verification failed (local ${buffer.length}B vs remote ${remote?.exists ? remote.size : "missing"}B)`
                    );
                }

                await fs.unlink(filePath);
                synced.push({ key, bytes: buffer.length });
            } catch (err) {
                failed.push({ key, error: err?.message || String(err) });
            }
        }
    }

    return { enabled: true, synced, failed, skippedToday };
}
