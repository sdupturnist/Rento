/**
 * Single source of truth for turning a worked-hours figure into a regular/overtime/holiday
 * split. A vehicle's own rent is always flat (no overtime concept) — this only ever applies
 * to an OPERATOR's hours, whether that operator is riding a VEHICLE block, staffing a
 * standalone OPERATOR block, or covering a DETOUR service block.
 *
 * Mirrors the OPERATOR branch of the original auto-generator formula. Every write path
 * (auto-generator, manual edit, backfill, missing-logs) must call this instead of
 * re-deriving it, so the rule can't drift out of sync between them again.
 */
export function splitOperatorHours(workedHours, { isWeekend, weekendTreatedAs, otLimit }) {
    const worked = Number(workedHours || 0);

    if (isWeekend && weekendTreatedAs === "HOLIDAY") {
        return { regularHours: 0, overtimeHours: 0, holidayHours: worked, isHolidayFlag: 1 };
    }
    if (isWeekend && weekendTreatedAs === "OVERTIME") {
        return { regularHours: 0, overtimeHours: worked, holidayHours: 0, isHolidayFlag: 0 };
    }
    // weekday, or weekend treated as NORMAL
    return {
        regularHours: Math.min(worked, otLimit),
        overtimeHours: Math.max(0, worked - otLimit),
        holidayHours: 0,
        isHolidayFlag: 0,
    };
}

/**
 * Person-mode labour uses the operator split, with an optional "OT disabled" switch.
 * When OT is off, every would-be overtime hour (daily over-limit, or a weekend treated as
 * OVERTIME) is billed as a regular hour. Holiday hours keep their holiday premium.
 */
export function splitLabourHours(workedHours, opts, otEnabled = true) {
    const split = splitOperatorHours(workedHours, opts);
    if (otEnabled === false || otEnabled === 0) {
        return {
            ...split,
            regularHours: split.regularHours + split.overtimeHours,
            overtimeHours: 0,
        };
    }
    return split;
}

/**
 * Resolves the effective full-day-hours / overtime-starts-after limits for a project,
 * falling back to global company settings. Mirrors the resolution order used across
 * the generator/backfill/edit paths: project.overtimeStartsAfter ?? project.fullDayHours
 * ?? global.overtimeStartsAfter. Project values <= 0 count as not set.
 */
export function resolveDayHourLimits({ projectFullDayHours, projectOvertimeStartsAfter, globalFullDayHours, globalOvertimeStartsAfter }) {
    let fullDayLimit = Number(globalFullDayHours);
    let otLimit = Number(globalOvertimeStartsAfter ?? globalFullDayHours);

    // A project value <= 0 (or not a number) means "not set": 0 hours of a day / OT from hour 0
    // is never intended and would give Infinity rates / an all-overtime day.
    const isSet = (v) => v !== null && v !== undefined && v !== "" && Number(v) > 0;
    if (isSet(projectFullDayHours)) {
        fullDayLimit = Number(projectFullDayHours);
        otLimit = Number(projectFullDayHours);
    }
    if (isSet(projectOvertimeStartsAfter)) {
        otLimit = Number(projectOvertimeStartsAfter);
    }

    return { fullDayLimit, otLimit };
}

export const DEFAULT_FULL_DAY_HOURS = 8;

/**
 * A usable "full day hours" divisor: the value when it is a finite number > 0, else `fallback`
 * (the same default of 8 the company-level `|| 8` fallbacks already use). Guards the
 * hourly-rate derivation (rate / fullDayHours) against a stored 0 / NaN, which would otherwise
 * give Infinity/NaN amounts.
 */
export function positiveFullDayHours(value, fallback = DEFAULT_FULL_DAY_HOURS) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** A project's "OT starts after" as stored: values <= 0 (or missing) mean "not set" and are stored as NULL. */
export function normalizeProjectOtStart(value) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
}

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Whether a calendar day ("YYYY-MM-DD") is one of the company's weekend days (JSON array of day names, or its JSON text). */
export function isWeekendDate(dateStr, weekendDays) {
    let days = weekendDays;
    if (typeof days === "string") {
        try { days = JSON.parse(days); } catch { days = []; }
    }
    if (!Array.isArray(days) || days.length === 0 || typeof dateStr !== "string") return false;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
    if (!m) return false;
    const name = WEEKDAY_NAMES[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()];
    return days.includes(name);
}

/**
 * How a MANUALLY entered/edited log's day is split, so it follows the company `weekendTreatedAs`
 * exactly like the auto generator instead of always booking weekend hours as overtime.
 * A ticked holiday always wins (HOLIDAY); a weekend day follows the company setting
 * (OVERTIME / HOLIDAY / NORMAL, default OVERTIME like the generator); any other day is a normal day.
 * Feed the result to splitOperatorHours / splitLabourHours as { isWeekend, weekendTreatedAs }.
 */
export function manualDayTreatment({ isWeekend, isHoliday }, companyWeekendTreatedAs) {
    if (isHoliday) return { isWeekend: true, weekendTreatedAs: "HOLIDAY" };
    return { isWeekend: !!isWeekend, weekendTreatedAs: companyWeekendTreatedAs || "OVERTIME" };
}

/**
 * Worked hours for an auto-generated full-day log: the full day plus planned overtime, never
 * more than the 24 hours a day has (and never less than the full day when planned OT is negative/NaN).
 */
export function clampWorkedHours(fullDayHours, plannedOvertimeHours) {
    const planned = Number(plannedOvertimeHours);
    const total = Number(fullDayHours) + (Number.isFinite(planned) && planned > 0 ? planned : 0);
    return Math.min(24, total);
}

/**
 * Error text when a block's full day + planned overtime would exceed 24 hours, else null.
 * Timed shifts ignore planned overtime (their duration is the worked hours) and are skipped.
 * Detour (Bundle Package) children are checked too, since they log with the same full day.
 */
export function findPlannedOvertimeOverflow(blocks, fullDayHours) {
    const check = (b) => !b?.isTimedShift && Number(fullDayHours) + (Number(b?.plannedOvertimeHours) || 0) > 24;
    for (const b of blocks || []) {
        if (check(b) || (b.detourChildren || []).some(check)) {
            return `Full day (${fullDayHours}h) plus planned overtime cannot exceed 24 hours in a day. Reduce the planned overtime hours.`;
        }
    }
    return null;
}
