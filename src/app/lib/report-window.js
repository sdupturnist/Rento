/**
 * Resolves the date window of a report from its month/year and dateFrom/dateTo filters.
 * Returns { from, to } as inclusive "YYYY-MM-DD" strings (either may be null = unbounded).
 * When both kinds of filter are given the window is their intersection. Pure string work, so
 * no timezone conversion can shift a day.
 */
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;

export function parseDateParam(value) {
    if (!value) return null;
    const m = DATE_RE.exec(String(value));
    return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function resolveReportWindow({ month, year, dateFrom, dateTo } = {}) {
    let from = parseDateParam(dateFrom);
    let to = parseDateParam(dateTo);

    const yearNum = year ? parseInt(year, 10) : null;
    const monthNum = month ? parseInt(month, 10) : null;
    if (yearNum && monthNum >= 1 && monthNum <= 12) {
        const mm = String(monthNum).padStart(2, "0");
        const lastDay = new Date(yearNum, monthNum, 0).getDate();
        const mFrom = `${yearNum}-${mm}-01`;
        const mTo = `${yearNum}-${mm}-${String(lastDay).padStart(2, "0")}`;
        if (!from || mFrom > from) from = mFrom;
        if (!to || mTo < to) to = mTo;
    } else if (yearNum) {
        const yFrom = `${yearNum}-01-01`;
        const yTo = `${yearNum}-12-31`;
        if (!from || yFrom > from) from = yFrom;
        if (!to || yTo < to) to = yTo;
    }
    return { from, to };
}
