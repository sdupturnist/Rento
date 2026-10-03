/**
 * Fetches EVERY row behind a paginated report's current filters, for Excel/PDF export.
 * The report pages only hold one page (50 rows) in memory, so exporting what is on screen
 * silently produced a partial file. This walks the same endpoint page by page (small pages so
 * it works whatever per-page cap the endpoint enforces) until the reported `total` is
 * collected, bounded by `maxRows`.
 *
 * buildUrl(page, perPage) -> the request URL for that page with the page's current filters.
 * rowsKey -> name of the array in the JSON response (or a function json => rows).
 * Returns { rows, total, truncated } - truncated is true when more rows exist than maxRows.
 */
export const EXPORT_MAX_ROWS = 10000;

export async function fetchAllReportRows(buildUrl, rowsKey, { pageSize = 100, maxRows = EXPORT_MAX_ROWS, fetchImpl } = {}) {
    const doFetch = fetchImpl || ((...args) => fetch(...args));
    const pick = typeof rowsKey === "function" ? rowsKey : (json) => json?.[rowsKey];
    const rows = [];
    let total = null;
    const maxPages = Math.ceil(maxRows / pageSize) + 1;
    for (let page = 1; page <= maxPages; page++) {
        const res = await doFetch(buildUrl(page, pageSize));
        if (!res.ok) throw new Error("Failed to fetch report data for export");
        const json = await res.json();
        const batch = pick(json) || [];
        if (total === null && json?.total !== undefined && json?.total !== null) total = Number(json.total);
        if (batch.length === 0) break;
        rows.push(...batch);
        if (rows.length >= maxRows) break;
        if (total !== null && rows.length >= total) break;
    }
    const truncated = rows.length > maxRows || (total !== null && total > Math.min(rows.length, maxRows));
    return { rows: rows.slice(0, maxRows), total: total ?? rows.length, truncated };
}
