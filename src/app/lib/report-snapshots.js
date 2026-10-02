/**
 * Helpers for reports that price a person's hours (Operator report, Labour-person report).
 *
 * Every daily_time_log is stamped at generation time with its regular/overtime/holiday hour
 * buckets and the person's hourly rate (rateSnapshot / operatorRateSnapshot) — the same stored
 * values timesheets and invoices bill from. Reports must read those, not re-derive them from
 * TODAY's rate or weekend/OT settings (that makes history change when a setting is edited and
 * disagree with the invoice). The live values are only a fallback for legacy rows whose
 * snapshot columns are NULL.
 */

const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

/**
 * Stored hour buckets for one log row, or null when the row has none (legacy / NULL columns /
 * all-zero buckets on a row that has worked hours) and the caller must re-derive them live.
 * `ridingOperator` is true for a VEHICLE row seen from its operator's side: the vehicle's own
 * buckets stay flat, the operator's real split lives in the operator* columns.
 */
export function getStoredHourBuckets(row, { ridingOperator = false } = {}) {
    const reg = num(ridingOperator ? row.operatorRegularHours : row.regularHours);
    const ot = num(ridingOperator ? row.operatorOvertimeHours : row.overtimeHours);
    const hol = num(ridingOperator ? row.operatorHolidayHours : row.holidayHours);
    if (reg === null || ot === null || hol === null) return null;
    const worked = Number(row.workedHours || 0);
    if (worked > 0 && reg + ot + hol === 0) return null;
    return { regularHours: reg, overtimeHours: ot, holidayHours: hol };
}

/**
 * Hourly rate for one log row: the stored snapshot, else the person's live rate (only for rows
 * created before the snapshot columns existed).
 */
export function getRowHourlyRate(row, { ridingOperator = false, liveRate = 0 } = {}) {
    const snap = num(ridingOperator ? row.operatorRateSnapshot : row.rateSnapshot);
    return snap !== null ? snap : Number(liveRate || 0);
}

export function priceHours({ regularHours, overtimeHours, holidayHours }, rate, overtimeMultiplier, holidayMultiplier) {
    return regularHours * rate + overtimeHours * rate * overtimeMultiplier + holidayHours * rate * holidayMultiplier;
}
