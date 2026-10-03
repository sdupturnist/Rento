/**
 * MySQL TINYINT(1) flags come back from mysql2 as the numbers 0/1, never as booleans, so a
 * strict `=== false` check never matches a stored 0. `isFlagOff` is true only when the flag is
 * explicitly stored as off (false / 0 / "0" / "false"); a missing row or a NULL/undefined value
 * is NOT off, so a "default ON" setting keeps its default exactly as before.
 */
export function isFlagOff(value) {
    if (value === false || value === 0) return true;
    if (typeof value === "string") {
        const s = value.trim().toLowerCase();
        return s === "0" || s === "false";
    }
    return false;
}
