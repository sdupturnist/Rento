import { describe, it, expect } from "vitest";
import { expenseMonthKey } from "./report-dates";

describe("expenseMonthKey (audit #11: 1st-of-month expense must stay in its month)", () => {
    it("uses the LOCAL calendar month of a Date (TZ-independent for a local-midnight date)", () => {
        // new Date(y, m, d) is local midnight - what mysql2 returns for a DATETIME 'YYYY-MM-01 00:00:00'.
        expect(expenseMonthKey(new Date(2026, 2, 1, 0, 0, 0))).toBe("2026-03");
        expect(expenseMonthKey(new Date(2026, 2, 31, 23, 59, 59))).toBe("2026-03");
        expect(expenseMonthKey(new Date(2026, 0, 1))).toBe("2026-01");
        expect(expenseMonthKey(new Date(2026, 11, 15))).toBe("2026-12");
    });
    it("the old toISOString approach was wrong east of UTC (documents the bug when TZ is ahead of UTC)", () => {
        const d = new Date(2026, 2, 1, 0, 0, 0);
        const old = d.toISOString().substring(0, 7);
        const offsetMinutes = d.getTimezoneOffset(); // negative east of UTC
        if (offsetMinutes < 0) expect(old).toBe("2026-02");
        else expect(old).toBe("2026-03");
        expect(expenseMonthKey(d)).toBe("2026-03");
    });
    it("handles strings and junk", () => {
        expect(expenseMonthKey("2026-03-01 00:00:00")).toBe("2026-03");
        expect(expenseMonthKey("2026-03-01T00:00:00.000Z")).toBe("2026-03");
        expect(expenseMonthKey(new Date("nope"))).toBe("unknown");
        expect(expenseMonthKey(null)).toBe("unknown");
    });
});
