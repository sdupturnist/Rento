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

/** Convert a rate in `rentType` to an hourly-equivalent (unknown/NULL type behaves like MONTHLY, as before). */
export function toHourlyRate(rate, rentType, fullDayHours) {
    const r = Number(rate || 0);
    if (rentType === "HOURLY") return r;
    const fdh = positiveFullDayHours(fullDayHours); // a stored 0/NaN must not give Infinity
    if (rentType === "DAILY") return r / fdh;
    return r / 30 / fdh;
}
