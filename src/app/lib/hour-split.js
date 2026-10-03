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
 * ?? global.overtimeStartsAfter.
 */
export function resolveDayHourLimits({ projectFullDayHours, projectOvertimeStartsAfter, globalFullDayHours, globalOvertimeStartsAfter }) {
    let fullDayLimit = Number(globalFullDayHours);
    let otLimit = Number(globalOvertimeStartsAfter ?? globalFullDayHours);

    if (projectFullDayHours !== null && projectFullDayHours !== undefined) {
        fullDayLimit = Number(projectFullDayHours);
        otLimit = Number(projectFullDayHours);
    }
    if (projectOvertimeStartsAfter !== null && projectOvertimeStartsAfter !== undefined) {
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
