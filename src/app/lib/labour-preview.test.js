import { describe, it, expect } from "vitest";
import { estimatePersonLabourHours } from "./labour-preview";

// 2026-10-05 is a Monday; 10-09 Friday, 10-10 Saturday, 10-11 Sunday.
const d = (s) => { const [y, m, day] = s.split("-").map(Number); return new Date(y, m - 1, day); };
const base = { fullDayHours: 8, otLimit: 8, plannedOvertimeHours: 0, weekendDays: ["Saturday", "Sunday"], labourOtEnabled: true };

describe("estimatePersonLabourHours", () => {
    it("plain weekdays: days x full day, no OT", () => {
        const r = estimatePersonLabourHours({ ...base, startDate: d("2026-10-05"), endDate: d("2026-10-07"), includeWeekends: false, weekendTreatedAs: "OVERTIME" });
        expect(r).toEqual({ regularHours: 24, overtimeHours: 0, holidayHours: 0, billedDays: 3 });
    });
    it("skips weekend days when the block does not include weekends", () => {
        const r = estimatePersonLabourHours({ ...base, startDate: d("2026-10-09"), endDate: d("2026-10-11"), includeWeekends: false, weekendTreatedAs: "HOLIDAY" });
        expect(r).toEqual({ regularHours: 8, overtimeHours: 0, holidayHours: 0, billedDays: 1 });
    });
    it("weekend treated as HOLIDAY routes those hours to holidayHours", () => {
        const r = estimatePersonLabourHours({ ...base, startDate: d("2026-10-09"), endDate: d("2026-10-11"), includeWeekends: true, weekendTreatedAs: "HOLIDAY" });
        expect(r).toEqual({ regularHours: 8, overtimeHours: 0, holidayHours: 16, billedDays: 3 });
    });
    it("weekend treated as OVERTIME routes those hours to overtimeHours", () => {
        const r = estimatePersonLabourHours({ ...base, startDate: d("2026-10-10"), endDate: d("2026-10-10"), includeWeekends: true, weekendTreatedAs: "OVERTIME" });
        expect(r).toEqual({ regularHours: 0, overtimeHours: 8, holidayHours: 0, billedDays: 1 });
    });
    it("planned OT is billed as OT while the OT switch is on", () => {
        const r = estimatePersonLabourHours({ ...base, plannedOvertimeHours: 2, startDate: d("2026-10-05"), endDate: d("2026-10-06"), includeWeekends: false, weekendTreatedAs: "OVERTIME" });
        expect(r).toMatchObject({ regularHours: 16, overtimeHours: 4, holidayHours: 0 });
    });
    it("planned OT is IGNORED (not even billed as regular) while the OT switch is off", () => {
        const r = estimatePersonLabourHours({ ...base, labourOtEnabled: false, plannedOvertimeHours: 2, startDate: d("2026-10-05"), endDate: d("2026-10-06"), includeWeekends: false, weekendTreatedAs: "OVERTIME" });
        expect(r).toMatchObject({ regularHours: 16, overtimeHours: 0, holidayHours: 0 });
    });
    it("OT off folds a weekend-as-OVERTIME day into regular hours; holiday keeps its premium bucket", () => {
        const ot = estimatePersonLabourHours({ ...base, labourOtEnabled: false, startDate: d("2026-10-10"), endDate: d("2026-10-10"), includeWeekends: true, weekendTreatedAs: "OVERTIME" });
        expect(ot).toMatchObject({ regularHours: 8, overtimeHours: 0, holidayHours: 0 });
        const hol = estimatePersonLabourHours({ ...base, labourOtEnabled: false, startDate: d("2026-10-10"), endDate: d("2026-10-10"), includeWeekends: true, weekendTreatedAs: "HOLIDAY" });
        expect(hol).toMatchObject({ regularHours: 0, overtimeHours: 0, holidayHours: 8 });
    });
    it("timed shift uses its duration and ignores planned OT", () => {
        const r = estimatePersonLabourHours({ ...base, plannedOvertimeHours: 3, isTimedShift: true, shiftDurationHours: 10, startDate: d("2026-10-05"), endDate: d("2026-10-05"), includeWeekends: false, weekendTreatedAs: "OVERTIME" });
        expect(r).toMatchObject({ regularHours: 8, overtimeHours: 2 });
    });
});
