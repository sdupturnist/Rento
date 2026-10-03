/**
 * "YYYY-MM" bucket for an expense date. mysql2 returns DATETIME columns as local-time Date
 * objects, so the calendar month must be read with LOCAL accessors - toISOString() converts to
 * UTC first, which in UTC+4 puts an expense dated 00:00 on the 1st into the previous month.
 * Strings ("2026-03-01 00:00:00" / ISO) are bucketed by their own date part.
 */
export function expenseMonthKey(value) {
    if (value instanceof Date) {
        if (isNaN(value.getTime())) return "unknown";
        return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}`;
    }
    const text = String(value ?? "");
    return /^\d{4}-\d{2}/.test(text) ? text.substring(0, 7) : "unknown";
}
