import { describe, it, expect } from "vitest";
import { hourBuckets, hourBucketsSql } from "./report-snapshots";
import { sumUnpairedLineHours } from "./timesheet-helpers";

const sum = (b) => b.regularHours + b.overtimeHours + b.holidayHours;

describe("hourBuckets (audit #9: regular + OT + holiday must equal worked hours)", () => {
    const rows = [
        { workedHours: 10, regularHours: 10, overtimeHours: 0, holidayHours: 0, operatorRegularHours: 8, operatorOvertimeHours: 2, operatorHolidayHours: 0 }, // riding operator, weekday OT
        { workedHours: 8, regularHours: 8, overtimeHours: 0, holidayHours: 0, operatorRegularHours: 0, operatorOvertimeHours: 0, operatorHolidayHours: 8 }, // weekend as holiday
        { workedHours: 8, regularHours: 8, overtimeHours: 0, holidayHours: 0, operatorRegularHours: null, operatorOvertimeHours: null, operatorHolidayHours: null }, // plain vehicle
        { workedHours: 10, regularHours: 8, overtimeHours: 2, holidayHours: 0 }, // standalone operator row
    ];
    it("every row's buckets add up to its worked hours", () => {
        for (const r of rows) expect(sum(hourBuckets(r))).toBe(r.workedHours);
    });
    it("rows without an operator split keep their own columns exactly as before", () => {
        expect(hourBuckets(rows[2])).toEqual({ regularHours: 8, overtimeHours: 0, holidayHours: 0 });
        expect(hourBuckets(rows[3])).toEqual({ regularHours: 8, overtimeHours: 2, holidayHours: 0 });
    });
    it("riding-operator rows use the operator split (the old sum gave 12 for a 10h day)", () => {
        expect(hourBuckets(rows[0])).toEqual({ regularHours: 8, overtimeHours: 2, holidayHours: 0 });
        const old = rows[0].regularHours + rows[0].overtimeHours + rows[0].operatorOvertimeHours;
        expect(old).toBe(12);
    });
    it("the SQL fragment mirrors the JS rule", () => {
        const s = hourBucketsSql("dtl");
        expect(s.regular).toContain("dtl.operatorRegularHours IS NOT NULL");
        expect(s.regular).toContain("THEN dtl.operatorRegularHours ELSE COALESCE(dtl.regularHours, 0)");
        expect(s.overtime).toContain("COALESCE(dtl.operatorOvertimeHours, 0)");
        expect(s.holiday).toContain("COALESCE(dtl.operatorHolidayHours, 0)");
    });
});

describe("sumUnpairedLineHours (audit #10: timesheet report must not double count vehicle + operator)", () => {
    const d = "2026-03-02";
    it("a vehicle line paired with its operator line counts once", () => {
        const lines = [
            { timesheetId: 1, date: d, blockType: "VEHICLE", vehicleId: 5, assignmentBlockId: 9, totalHours: 8 },
            { timesheetId: 1, date: d, blockType: "OPERATOR", vehicleId: 5, assignmentBlockId: 9, totalHours: 8 },
        ];
        expect(sumUnpairedLineHours(lines)).toBe(8); // was 16
    });
    it("unpaired vehicle lines, other vehicles/days/blocks and non-vehicle lines all still count", () => {
        const lines = [
            { timesheetId: 1, date: d, blockType: "VEHICLE", vehicleId: 5, assignmentBlockId: 9, totalHours: 8 },
            { timesheetId: 1, date: d, blockType: "OPERATOR", vehicleId: 5, assignmentBlockId: 9, totalHours: 8 },
            { timesheetId: 1, date: d, blockType: "VEHICLE", vehicleId: 6, assignmentBlockId: 10, totalHours: 6 },   // no operator
            { timesheetId: 1, date: "2026-03-03", blockType: "VEHICLE", vehicleId: 5, assignmentBlockId: 9, totalHours: 7 }, // other day
            { timesheetId: 1, date: d, blockType: "LABOUR", vehicleId: null, assignmentBlockId: 11, totalHours: 4 },
            { timesheetId: 1, date: d, blockType: "OPERATOR", vehicleId: null, assignmentBlockId: 12, totalHours: 5 },   // standalone operator
        ];
        expect(sumUnpairedLineHours(lines)).toBe(8 + 6 + 7 + 4 + 5);
    });
    it("matches the PDF/e-mail rule and handles empty input", () => {
        expect(sumUnpairedLineHours([])).toBe(0);
        expect(sumUnpairedLineHours(undefined)).toBe(0);
        expect(sumUnpairedLineHours([{ date: d, blockType: "VEHICLE", vehicleId: 1, totalHours: "3.5" }])).toBe(3.5);
    });
});

import { findZeroBilledResources } from "./timesheet-helpers";

describe("findZeroBilledResources (audit #5 - visible warning on timesheet generation)", () => {
    it("flags a zero-rate resource, ignores billed, non-billable, detour and idle lines", () => {
        const w = findZeroBilledResources([
            { blockType: "VEHICLE", resourceNameSnapshot: "EX-1", regularHours: 8, calculatedAmount: 0 },
            { blockType: "VEHICLE", resourceNameSnapshot: "EX-1", regularHours: 8, calculatedAmount: 0 }, // same resource, second day -> one warning
            { blockType: "VEHICLE", resourceNameSnapshot: "CR-2", regularHours: 8, calculatedAmount: 800 },
            { blockType: "OPERATOR", resourceNameSnapshot: "Ali", regularHours: 8, calculatedAmount: 0, isBillable: 0 },
            { blockType: "VEHICLE", resourceNameSnapshot: "D-3", regularHours: 8, calculatedAmount: 0, detourBlockId: 4 },
            { blockType: "MATERIAL", resourceNameSnapshot: "Sand", quantity: 0, calculatedAmount: 0 },
        ]);
        expect(w).toEqual(["EX-1 (vehicle) bills 0 on this timesheet - its rate is 0 or missing."]);
    });
    it("a resource billed on any day is not flagged; empty input is fine", () => {
        expect(findZeroBilledResources([
            { blockType: "OPERATOR", resourceNameSnapshot: "Ali", regularHours: 8, calculatedAmount: 0 },
            { blockType: "OPERATOR", resourceNameSnapshot: "Ali", regularHours: 8, calculatedAmount: 400 },
        ])).toEqual([]);
        expect(findZeroBilledResources(undefined)).toEqual([]);
    });
});
