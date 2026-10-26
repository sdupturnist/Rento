/**
 * Unit handling for `daily_time_logs.rateSnapshot` / `timesheet_lines.rateSnapshot`.
 *
 * A VEHICLE row's rateSnapshot is the vehicle's `baseRentAmount` at the time the row was created,
 * expressed in that vehicle's `baseRentType` (HOURLY / DAILY / MONTHLY) AT THAT TIME. The unit is
 * stored next to it in `rentTypeSnapshot`, so editing the vehicle's rent type later can't
 * re-interpret old rows (e.g. a DAILY 800 log priced as 800/hour after the vehicle flips to HOURLY).
 *
 * Rows created before the column existed carry NULL and fall back to the vehicle's CURRENT
 * baseRentType (the historical behaviour; the migration script backfills those once).
 */
import { positiveFullDayHours } from "@/app/lib/hour-split";

export const RENT_TYPES = ["HOURLY", "DAILY", "MONTHLY"];

export function normalizeRentType(v) {
    const u = typeof v === "string" ? v.trim().toUpperCase() : "";
    return RENT_TYPES.includes(u) ? u : null;
}

/**
 * Unit to use for a row's rate. The snapshotted unit only applies together with a snapshotted
 * rate: when rateSnapshot is NULL the caller prices from the vehicle's live baseRentAmount, which
 * is in the vehicle's live unit.
 */
export function effectiveRentType({ rateSnapshot, rentTypeSnapshot, currentRentType }) {
    const snap = normalizeRentType(rentTypeSnapshot);
    if (rateSnapshot != null && snap) return snap;
    return currentRentType;
}

export const MONTHLY_RATE_BASES = ["FIXED_30", "CALENDAR_MONTH"];

export function normalizeMonthlyRateBasis(v) {
    const u = typeof v === "string" ? v.trim().toUpperCase() : "";
    return MONTHLY_RATE_BASES.includes(u) ? u : "FIXED_30";
}

/** Days in the calendar month of a log's date (Date or "YYYY-MM-DD..." string); 30 when unreadable. */
export function daysInMonthOf(date) {
    let y, m;
    if (typeof date === "string" && /^\d{4}-\d{2}/.test(date)) {
        y = Number(date.slice(0, 4));
        m = Number(date.slice(5, 7));
    } else {
        const d = date instanceof Date ? date : new Date(date);
        if (date == null || isNaN(d.getTime())) return 30;
        // mysql2 returns DATE columns as local-midnight Dates: read with local accessors.
        y = d.getFullYear();
        m = d.getMonth() + 1;
    }
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Divisor that turns a MONTHLY rate into a daily one: 30 (FIXED_30, the historical rule) or the
 * number of days in the month of `date` (CALENDAR_MONTH). A missing date falls back to 30.
 */
export function monthlyDivisor(monthlyRateBasis, date) {
    if (normalizeMonthlyRateBasis(monthlyRateBasis) === "CALENDAR_MONTH" && date != null) return daysInMonthOf(date);
    return 30;
}

/**
 * Convert a rate in `rentType` to an hourly-equivalent (unknown/NULL type behaves like MONTHLY, as before).
 * `opts.monthlyRateBasis` / `opts.date` only matter for MONTHLY: with CALENDAR_MONTH the rate is
 * divided by the days in the month of `date` instead of 30.
 */
export function toHourlyRate(rate, rentType, fullDayHours, { monthlyRateBasis = "FIXED_30", date = null } = {}) {
    const r = Number(rate || 0);
    if (rentType === "HOURLY") return r;
    const fdh = positiveFullDayHours(fullDayHours); // a stored 0/NaN must not give Infinity
    if (rentType === "DAILY") return r / fdh;
    return r / monthlyDivisor(monthlyRateBasis, date) / fdh;
}
