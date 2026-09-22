/**
 * shift-utils.js
 *
 * Pure helpers for timed assignment-block "shifts" (start date + start time +
 * duration in hours). No DB access — safe to import from the Next.js app,
 * the standalone RENT_CRON daemon, and unit tests alike.
 *
 * A shift is stored as ONE row keyed to its start date. Its real-world
 * interval can cross midnight (an "overnight" shift), which only matters for
 * conflict/availability checking — billing, weekend/holiday status, and the
 * regular/overtime split are all governed purely by the start date and the
 * total duration (see CLAUDE.md-adjacent plan notes / product decision).
 *
 * WHY reuse toLocalMidnight/toLocalDateStr: mirrors date-utils.js's rule of
 * never doing UTC-based date math on values that came from user input or the
 * DB, so shift math doesn't drift by a day under non-UTC server timezones.
 */
import { toLocalDateStr, toLocalMidnight } from "@/app/lib/date-utils";

export const MAX_SHIFT_DURATION_HOURS = 24;

const TIME_PATTERN = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/**
 * Validates a shift duration in hours: must be a finite number, > 0, and
 * <= 24 (a shift cannot be longer than a full day).
 */
export function isValidShiftDuration(durationHours) {
    const n = Number(durationHours);
    return Number.isFinite(n) && n > 0 && n <= MAX_SHIFT_DURATION_HOURS;
}

/**
 * Validates a "HH:MM" or "HH:MM:SS" time-of-day string (as produced by an
 * <input type="time"> or returned by mysql2 for a TIME column).
 */
export function isValidShiftTimeString(shiftStartTime) {
    if (typeof shiftStartTime !== "string") return false;
    const match = TIME_PATTERN.exec(shiftStartTime.trim());
    if (!match) return false;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    const seconds = match[3] !== undefined ? Number(match[3]) : 0;
    return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59 && seconds >= 0 && seconds <= 59;
}

function parseShiftTimeParts(shiftStartTime) {
    const match = TIME_PATTERN.exec(String(shiftStartTime || "").trim());
    if (!match) {
        throw new Error(`Invalid shift time string: ${shiftStartTime}`);
    }
    return {
        hours: Number(match[1]),
        minutes: Number(match[2]),
        seconds: match[3] !== undefined ? Number(match[3]) : 0,
    };
}

/**
 * Combines a "YYYY-MM-DD" date string (or Date) with a "HH:MM[:SS]" time
 * string into a local Date representing the shift's real start instant.
 */
export function computeShiftStartAt(dateStr, shiftStartTime) {
    const base = toLocalMidnight(dateStr);
    const { hours, minutes, seconds } = parseShiftTimeParts(shiftStartTime);
    return new Date(base.getFullYear(), base.getMonth(), base.getDate(), hours, minutes, seconds, 0);
}

/**
 * Adds a duration (in hours) to a shift start instant. Naturally crosses
 * midnight into the next calendar day when the duration pushes past 24:00.
 */
export function computeShiftEndAt(shiftStartAt, durationHours) {
    const startAt = shiftStartAt instanceof Date ? shiftStartAt : new Date(shiftStartAt);
    const ms = Number(durationHours) * 60 * 60 * 1000;
    return new Date(startAt.getTime() + ms);
}

/**
 * Computes the real [startAt, endAt) interval for a shift, plus whether it
 * crosses midnight. This is the interval conflict/availability checks should
 * compare — never the bare date range.
 */
export function shiftInterval(dateStr, shiftStartTime, durationHours) {
    const startAt = computeShiftStartAt(dateStr, shiftStartTime);
    const endAt = computeShiftEndAt(startAt, durationHours);
    const isOvernight = toLocalDateStr(endAt) !== toLocalDateStr(startAt);
    return { startAt, endAt, isOvernight };
}

/**
 * Strict, end-exclusive overlap test: back-to-back intervals (one ending
 * exactly when the other starts) do NOT count as overlapping. Use this for
 * all timed-shift-vs-timed-shift comparisons.
 */
export function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
    return aStart < bEnd && bStart < aEnd;
}

function formatClock(d) {
    const period = d.getHours() >= 12 ? "PM" : "AM";
    const hours12 = d.getHours() % 12 || 12;
    return `${String(hours12).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} ${period}`;
}

/**
 * Human-readable shift label, e.g. "10:00 PM–06:00 AM (+1)" for an overnight
 * shift, or "06:00 AM–02:00 PM" for a same-day one.
 */
export function formatShiftLabel(shiftStartAt, durationHours) {
    const startAt = shiftStartAt instanceof Date ? shiftStartAt : new Date(shiftStartAt);
    const endAt = computeShiftEndAt(startAt, durationHours);
    const dayDiff = Math.round((toLocalMidnight(endAt).getTime() - toLocalMidnight(startAt).getTime()) / 86400000);
    return `${formatClock(startAt)}–${formatClock(endAt)}${dayDiff > 0 ? ` (+${dayDiff})` : ""}`;
}

// The AM/PM suffix is optional so this still matches snapshots written before
// formatShiftLabel switched from 24-hour to 12-hour clock formatting.
const SHIFT_LABEL_SUFFIX_PATTERN = /\[(\d{1,2}:\d{2}(?: ?[AP]M)?–\d{1,2}:\d{2}(?: ?[AP]M)?(?: \(\+\d+\))?)\]\s*$/;

/**
 * Pulls the trailing "[06:00 AM–02:00 PM]" shift-time suffix back out of a
 * timesheet line's resourceNameSnapshot (appended by
 * timesheet-helpers.js's appendShiftLabel at generation time). There is no
 * dedicated shift-time column on timesheet_lines — the snapshot text is the
 * only place a timed shift's hours survive — so display code that needs to
 * show the shift range reads it back out of the name here instead of
 * re-deriving it from a DTL row that's no longer in scope.
 */
export function extractShiftLabel(resourceNameSnapshot) {
    if (!resourceNameSnapshot) return null;
    const match = SHIFT_LABEL_SUFFIX_PATTERN.exec(resourceNameSnapshot);
    return match ? match[1] : null;
}
