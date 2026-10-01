import { describe, it, expect } from "vitest";
import { splitOperatorHours, splitLabourHours } from "./hour-split";

describe("splitLabourHours", () => {
    const wd = { isWeekend: false, weekendTreatedAs: "OVERTIME", otLimit: 8 };
    const weekendOT = { isWeekend: true, weekendTreatedAs: "OVERTIME", otLimit: 8 };
    const weekendHol = { isWeekend: true, weekendTreatedAs: "HOLIDAY", otLimit: 8 };

    it("OT on: weekday matches the operator split", () => {
        expect(splitLabourHours(10, wd, true)).toEqual(splitOperatorHours(10, wd));
        expect(splitLabourHours(10, wd, true)).toMatchObject({ regularHours: 8, overtimeHours: 2, holidayHours: 0 });
    });

    it("OT off: weekday over-limit hours become regular", () => {
        expect(splitLabourHours(10, wd, false)).toMatchObject({ regularHours: 10, overtimeHours: 0, holidayHours: 0 });
    });

    it("OT on: weekend treated as OVERTIME is all overtime", () => {
        expect(splitLabourHours(9, weekendOT, true)).toMatchObject({ regularHours: 0, overtimeHours: 9, holidayHours: 0 });
    });

    it("OT off: weekend treated as OVERTIME is all regular", () => {
        expect(splitLabourHours(9, weekendOT, false)).toMatchObject({ regularHours: 9, overtimeHours: 0, holidayHours: 0 });
    });

    it("holiday hours keep the holiday split whether OT is on or off", () => {
        for (const ot of [true, false]) {
            expect(splitLabourHours(9, weekendHol, ot)).toMatchObject({ regularHours: 0, overtimeHours: 0, holidayHours: 9, isHolidayFlag: 1 });
        }
    });

    it("defaults to OT enabled", () => {
        expect(splitLabourHours(10, wd)).toMatchObject({ regularHours: 8, overtimeHours: 2 });
    });
});
