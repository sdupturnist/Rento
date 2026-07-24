/**
 * Tail-first paginated JSONL reader for audit / activity / cron logs.
 *
 * The on-disk layout uses daily-rotated files (e.g. `2026-04-29.jsonl`).
 * A "page" of results comes from walking back through the day files until
 * we have `limit` matching entries OR we exhaust the requested date range.
 *
 * Filters supported:
 *   - action (exact match)
 *   - entityType (exact match)
 *   - entityId (number, matches stringified)
 *   - userId (number)
 *   - search (substring, case-insensitive, matched against description+action)
 *   - from / to (ISO date strings inclusive — limits which day files we touch)
 *
 * Pagination uses an opaque cursor of the form `<dayIso>:<lineIndexFromEnd>`
 * so callers can request "more" without re-loading from the very latest day.
 */

import fs from "fs/promises";
import path from "path";
import { toLocalDateStr } from "@/app/lib/date-utils";
import { getUploadRootDir } from "@/app/lib/file-storage";
import { getStorage } from "@/app/lib/storage";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;
const DEFAULT_LOOKBACK_DAYS = 30;

function parseLineSafe(line) {
    if (!line) return null;
    try {
        return JSON.parse(line);
    } catch {
        return null;
    }
}

function dayIso(date) {
    return toLocalDateStr(date);
}

function listDayFiles(directory, fromIso, toIso) {
    // Generate ISO day strings between fromIso..toIso inclusive, walked backwards.
    const out = [];
    const cursor = new Date(`${toIso}T00:00:00Z`);
    const stop = new Date(`${fromIso}T00:00:00Z`);
    while (cursor.getTime() >= stop.getTime()) {
        out.push({
            iso: dayIso(cursor),
            file: path.join(directory, `${dayIso(cursor)}.jsonl`),
        });
        cursor.setUTCDate(cursor.getUTCDate() - 1);
    }
    return out;
}

function matchesFilters(entry, filters) {
    if (!entry) return false;
    if (filters.action && entry.action !== filters.action) return false;
    if (filters.entityType && entry.entityType !== filters.entityType) return false;
    if (filters.entityId !== undefined && filters.entityId !== null) {
        const want = String(filters.entityId);
        if (String(entry.entityId ?? "") !== want) return false;
    }
    if (filters.userId !== undefined && filters.userId !== null) {
        const actor = entry.actor || entry.user || {};
        const want = Number(filters.userId);
        const got = Number(actor.userId ?? entry.userId ?? NaN);
        if (got !== want) return false;
    }
    if (filters.search) {
        const haystack = `${entry.description || ""} ${entry.action || ""}`.toLowerCase();
        if (!haystack.includes(String(filters.search).toLowerCase())) return false;
    }
    return true;
}

function splitReversed(raw) {
    if (!raw) return [];
    const lines = raw.split("\n");
    // Drop trailing empty line from final newline.
    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    // Reverse so newest-first within the day.
    return lines.reverse();
}

// Falls back to S3 for day files that no longer exist on local disk — e.g. a day already
// archived and deleted locally by log-sync.js's daily job, or logs written before a host
// migration. Log archival is gated on LOG_S3_SYNC (independent of STORAGE_DRIVER, which only
// controls attachment storage — see log-sync.js), so this must check LOG_S3_SYNC and talk to
// the S3 adapter directly rather than going through getStorage(), which follows STORAGE_DRIVER
// and would resolve to the local adapter (finding nothing) whenever attachments stay local
// while logs still archive to S3.
async function readDayLinesFromRemote(filePath) {
    const s3Configured = (process.env.STORAGE_DRIVER || "local").trim().toLowerCase() === "s3";
    const logsArchiveToS3 = (process.env.LOG_S3_SYNC || "").trim().toLowerCase() === "true";
    if (!s3Configured && !logsArchiveToS3) return [];
    try {
        const key = path.relative(getUploadRootDir(), filePath).split(path.sep).join("/");
        const adapter = s3Configured ? await getStorage() : (await import("@/app/lib/storage/adapter-s3")).s3Adapter;
        const buffer = await adapter.read(key);
        return splitReversed(buffer.toString("utf8"));
    } catch {
        return [];
    }
}

async function readDayLinesReversed(filePath) {
    try {
        const raw = await fs.readFile(filePath, "utf8");
        return splitReversed(raw);
    } catch (err) {
        if (err?.code === "ENOENT") return readDayLinesFromRemote(filePath);
        throw err;
    }
}

/**
 * Read a paginated page of entries from a directory of daily JSONL files.
 *
 * @param {object} opts
 * @param {string} opts.directory     - Absolute directory containing <iso>.jsonl files.
 * @param {object} [opts.filters]     - See header for shape.
 * @param {number} [opts.limit]       - Max entries to return (default 50, capped at 500).
 * @param {string} [opts.cursor]      - Opaque cursor from a previous response.
 * @param {number} [opts.lookbackDays] - How many days back to walk if no `from` filter.
 *
 * @returns {Promise<{entries: object[], nextCursor: string|null, scanned: number}>}
 */
export async function readLogPage({
    directory,
    filters = {},
    limit = DEFAULT_LIMIT,
    cursor = null,
    lookbackDays = DEFAULT_LOOKBACK_DAYS,
}) {
    const cap = Math.min(MAX_LIMIT, Math.max(1, Number(limit) || DEFAULT_LIMIT));

    const today = new Date();
    const toIso = filters.to ? String(filters.to).slice(0, 10) : dayIso(today);
    const defaultFrom = new Date(today.getTime() - (lookbackDays - 1) * 86400000);
    const fromIso = filters.from ? String(filters.from).slice(0, 10) : dayIso(defaultFrom);

    let cursorDay = null;
    let cursorOffset = 0;
    if (cursor) {
        const parts = String(cursor).split(":");
        if (parts.length === 2) {
            cursorDay = parts[0];
            cursorOffset = Math.max(0, Number.parseInt(parts[1], 10) || 0);
        }
    }

    const days = listDayFiles(directory, fromIso, cursorDay || toIso);
    const entries = [];
    let scanned = 0;
    let nextCursor = null;

    for (const day of days) {
        const lines = await readDayLinesReversed(day.file);
        const startIndex = (cursorDay && day.iso === cursorDay) ? cursorOffset : 0;
        for (let i = startIndex; i < lines.length; i += 1) {
            scanned += 1;
            const entry = parseLineSafe(lines[i]);
            if (!entry) continue;
            if (!matchesFilters(entry, filters)) continue;

            entries.push(entry);
            if (entries.length >= cap) {
                // Build the cursor pointing at the NEXT line within this day file.
                const nextOffset = i + 1;
                if (nextOffset < lines.length) {
                    nextCursor = `${day.iso}:${nextOffset}`;
                } else {
                    // Roll forward to the next (older) day, offset 0.
                    const next = new Date(`${day.iso}T00:00:00Z`);
                    next.setUTCDate(next.getUTCDate() - 1);
                    if (dayIso(next) >= fromIso) {
                        nextCursor = `${dayIso(next)}:0`;
                    }
                }
                return { entries, nextCursor, scanned };
            }
        }
        // If we cursor-started in the middle of this day, reset for older days.
        cursorDay = null;
        cursorOffset = 0;
    }

    return { entries, nextCursor, scanned };
}

/**
 * Count the total matching entries across the requested date range/lookback window.
 *
 * @param {object} opts
 * @param {string} opts.directory     - Absolute directory containing <iso>.jsonl files.
 * @param {object} [opts.filters]     - Filters.
 * @param {number} [opts.lookbackDays] - Lookback window.
 *
 * @returns {Promise<number>} - The total count of matching entries.
 */
export async function countLogEntries({
    directory,
    filters = {},
    lookbackDays = DEFAULT_LOOKBACK_DAYS,
}) {
    const today = new Date();
    const toIso = filters.to ? String(filters.to).slice(0, 10) : dayIso(today);
    const defaultFrom = new Date(today.getTime() - (lookbackDays - 1) * 86400000);
    const fromIso = filters.from ? String(filters.from).slice(0, 10) : dayIso(defaultFrom);

    const days = listDayFiles(directory, fromIso, toIso);
    let total = 0;

    for (const day of days) {
        const lines = await readDayLinesReversed(day.file);
        for (let i = 0; i < lines.length; i += 1) {
            const entry = parseLineSafe(lines[i]);
            if (!entry) continue;
            if (!matchesFilters(entry, filters)) continue;
            total += 1;
        }
    }

    return total;
}
