/**
 * 1-based page / perPage parsing for list + report routes. `page` is at least 1 and `perPage` is
 * clamped to 1..maxPerPage, so a hostile or accidental `page=-3` / `perPage=0` / `perPage=1e9`
 * can no longer produce a negative OFFSET (SQL error -> 500) or an unbounded result set.
 * Missing / non-numeric values fall back to page 1 and `defaultPerPage`, exactly as the inline
 * `parseInt(x || default) || default` code did. Internal callers ask for up to 1000 rows at once
 * (assignment dropdowns, bulk time-log entry), hence the default ceiling of 1000.
 */
export function parsePaging(searchParams, { defaultPerPage = 50, maxPerPage = 1000 } = {}) {
    const rawPage = parseInt(searchParams.get("page") || "1", 10);
    const rawPer = parseInt(searchParams.get("perPage") || String(defaultPerPage), 10);
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
    const perPage = Math.min(Math.max(Number.isFinite(rawPer) && rawPer !== 0 ? rawPer : defaultPerPage, 1), maxPerPage);
    return { page, perPage, offset: (page - 1) * perPage };
}
