/**
 * date-utils.js
 *
 * Timezone-safe date helpers for RentERP.
 *
 * WHY: MySQL `DATE` columns are retrieved by mysql2 as JavaScript Date objects
 * set to midnight *local* time on the server. Calling `.toISOString()` on them
 * converts to UTC before extracting the date portion, which shifts dates by
 * one day for positive timezone offsets (e.g. UTC+4 midnight → prior UTC day).
 *
 * RULE: Never call `.toISOString().slice(0, 10)` on a date that came from the
 * database or was constructed from user input — use `toLocalDateStr()` instead.
 * `.toISOString()` is fine for full ISO timestamps (logs, cron IDs, etc.)
 * where UTC precision is correct and desired.
 */

/**
 * Converts a Date object or date-like value into a local `YYYY-MM-DD` string,
 * avoiding any UTC conversion that would shift the date.
 *
 * @param {Date|string|number} date - A Date object or value parseable by `new Date()`.
 * @returns {string} Local date string in `YYYY-MM-DD` format, or `""` if invalid.
 */
export function toLocalDateStr(date) {
    const d = date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) return "";
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
}

/**
 * Parses a date string or Date to local midnight Date object (avoids UTC parse shift).
 * Useful when constructing a Date from a `YYYY-MM-DD` string without timezone surprises.
 *
 * @param {string|Date} date - Date string (YYYY-MM-DD or ISO) or Date object.
 * @returns {Date} A Date set to local midnight.
 */
export function toLocalMidnight(date) {
    if (date instanceof Date) {
        return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
    }
    // Parse only the date portion to avoid UTC shift
    const [y, m, d] = String(date).split("T")[0].split("-").map(Number);
    return new Date(y, m - 1, d, 0, 0, 0, 0);
}
