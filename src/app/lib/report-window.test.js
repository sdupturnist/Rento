import { describe, it, expect } from "vitest";
import { resolveReportWindow, parseDateParam } from "./report-window";

describe("resolveReportWindow", () => {
    it("returns an unbounded window with no filters", () => {
        expect(resolveReportWindow({})).toEqual({ from: null, to: null });
    });
    it("month + year covers exactly that month (leap February)", () => {
        expect(resolveReportWindow({ month: "2", year: "2028" })).toEqual({ from: "2028-02-01", to: "2028-02-29" });
        expect(resolveReportWindow({ month: "10", year: "2026" })).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    });
    it("year only covers the whole year", () => {
        expect(resolveReportWindow({ year: "2026" })).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    });
    it("explicit from/to are taken as-is (ISO timestamps keep their date part)", () => {
        expect(resolveReportWindow({ dateFrom: "2026-10-03T00:00:00", dateTo: "2026-10-09" })).toEqual({ from: "2026-10-03", to: "2026-10-09" });
    });
    it("intersects month/year with from/to", () => {
        expect(resolveReportWindow({ month: "10", year: "2026", dateFrom: "2026-10-05", dateTo: "2026-11-20" }))
            .toEqual({ from: "2026-10-05", to: "2026-10-31" });
        expect(resolveReportWindow({ month: "10", year: "2026", dateFrom: "2026-09-01", dateTo: "2026-10-10" }))
            .toEqual({ from: "2026-10-01", to: "2026-10-10" });
    });
    it("ignores garbage", () => {
        expect(parseDateParam("nope")).toBeNull();
        expect(resolveReportWindow({ dateFrom: "x", dateTo: "" })).toEqual({ from: null, to: null });
    });
});
