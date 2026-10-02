import { describe, it, expect } from "vitest";
import { formatPDFDate } from "./pdf-common";

// mysql2 hands DATE columns back as local-midnight Dates. UTC accessors printed the
// previous day on hosts east of UTC (Asia/Dubai); run with TZ=Asia/Dubai to see it.
describe("formatPDFDate (local-midnight dates)", () => {
    const d = new Date(2026, 9, 15); // 15 Oct 2026 local midnight
    it("prints the same calendar day in every format", () => {
        expect(formatPDFDate(d, "dd MMM yyyy")).toBe("15 Oct 2026");
        expect(formatPDFDate(d)).toBe("15/10/2026");
        expect(formatPDFDate(d, "PPP")).toBe("October 15, 2026");
    });
    it("handles month/year boundaries", () => {
        expect(formatPDFDate(new Date(2026, 0, 1), "dd MMM yyyy")).toBe("01 Jan 2026");
    });
    it("returns - for empty/invalid", () => {
        expect(formatPDFDate(null)).toBe("-");
        expect(formatPDFDate("nope")).toBe("-");
    });
});
