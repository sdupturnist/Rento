// Only statements that cannot change data may be auto-retried after a dropped connection.
// A write whose first attempt reached MySQL and committed (the reply was lost) would be
// executed twice by a blind retry — duplicate rows, double updates. Reads are always safe.
export function isRetrySafeSql(sql) {
    return typeof sql === "string" && /^\s*\(?\s*(SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i.test(sql) && !/\bFOR\s+UPDATE\b|\bLOCK\s+IN\s+SHARE\s+MODE\b|\bINTO\s+(OUTFILE|DUMPFILE)\b/i.test(sql);
}
