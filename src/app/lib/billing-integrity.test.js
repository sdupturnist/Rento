import { describe, it, expect } from "vitest";
import { aggregateLogsIntoLines } from "./timesheet-helpers";
import { splitOperatorHours, resolveDayHourLimits, normalizeProjectOtStart, manualDayTreatment, isWeekendDate, clampWorkedHours, findPlannedOvertimeOverflow } from "./hour-split";
import { toHourlyRate, daysInMonthOf, monthlyDivisor, normalizeMonthlyRateBasis } from "./rent-type-snapshot";
import { computeInvoiceItemTotal, roundMoney, findUnchangedLineTotals, resolveBillingFullDayHours, resolveBillingMonthlyBasis, timesheetBillingBasisDiffers, invoiceLockedMessage } from "./invoice-totals";
import { bundlePackageLabel } from "./bundle-label";

const settings = { fullDayHours: 8, overtimeStartsAfter: 8, overtimeMultiplier: 1.5, holidayMultiplier: 2, weekendTreatedAs: "OVERTIME" };

describe("I. bill from the hours stored on the DTL", () => {
    const operatorLog = (over = {}) => ({
        blockType: "OPERATOR", date: "2026-06-08", operatorId: 5, workedHours: 10, isHoliday: false, isWeekend: false,
        regularHours: 8, overtimeHours: 2, holidayHours: 0, rateSnapshot: 10, operator_name: "Op", ...over,
    });

    it("standalone OPERATOR: stored buckets win even when today's OT limit would split differently", () => {
        // stored 8 + 2 OT; the CURRENT setting says OT starts after 10 -> a re-split would give 10 regular
        const [line] = aggregateLogsIntoLines([operatorLog()], { ...settings, overtimeStartsAfter: 10 });
        expect([line.regularHours, line.overtimeHours, line.holidayHours]).toEqual([8, 2, 0]);
        expect(line.calculatedAmount).toBe(8 * 10 + 2 * 10 * 1.5);
    });

    it("standalone OPERATOR legacy row (all stored buckets 0 with worked hours) falls back to the re-split", () => {
        const [line] = aggregateLogsIntoLines([operatorLog({ regularHours: 0, overtimeHours: 0, holidayHours: 0 })], { ...settings, overtimeStartsAfter: 8 });
        expect([line.regularHours, line.overtimeHours]).toEqual([8, 2]);
    });

    it("weekend log keeps the stored weekend bucket after weekendTreatedAs changes", () => {
        const log = operatorLog({ isWeekend: true, regularHours: 0, overtimeHours: 0, holidayHours: 10 }); // generated when weekends were HOLIDAY
        const [line] = aggregateLogsIntoLines([log], { ...settings, weekendTreatedAs: "NORMAL" });
        expect(line.holidayHours).toBe(10);
        expect(line.calculatedAmount).toBe(10 * 10 * 2);
    });

    const ridingLog = (over = {}) => ({
        blockType: "VEHICLE", date: "2026-06-08", vehicleId: 1, operatorId: 5, workedHours: 10, isHoliday: false, isWeekend: false,
        rateSnapshot: 800, rentTypeSnapshot: "DAILY", operatorRateSnapshot: 10, operator_name: "Op", vehicle_regNo: "V-1",
        operatorRegularHours: "8.00", operatorOvertimeHours: "2.00", operatorHolidayHours: "0.00", ...over,
    });

    it("riding operator: operator* buckets (DECIMAL strings) win over a re-split", () => {
        const lines = aggregateLogsIntoLines([ridingLog()], { ...settings, overtimeStartsAfter: 10 });
        const op = lines.find((l) => l.blockType === "OPERATOR");
        expect([op.regularHours, op.overtimeHours, op.holidayHours]).toEqual([8, 2, 0]);
    });

    it("riding operator legacy row (operator* buckets NULL) re-splits with the current settings", () => {
        const legacy = ridingLog({ operatorRegularHours: null, operatorOvertimeHours: null, operatorHolidayHours: null });
        const op = aggregateLogsIntoLines([legacy], { ...settings, overtimeStartsAfter: 10 }).find((l) => l.blockType === "OPERATOR");
        expect([op.regularHours, op.overtimeHours]).toEqual([10, 0]);
    });

    it("person labour: stored buckets win; the timesheet's OT-off switch still folds OT into regular", () => {
        const log = { blockType: "LABOUR", labourMode: "PERSON", date: "2026-06-08", labourTypeId: 3, workedHours: 10, regularHours: 8, overtimeHours: 2, holidayHours: 0, rateSnapshot: 5, labour_type_name: "Mason" };
        const [on] = aggregateLogsIntoLines([log], { ...settings, overtimeStartsAfter: 10, labourOtEnabled: true });
        expect([on.regularHours, on.overtimeHours]).toEqual([8, 2]);
        const [off] = aggregateLogsIntoLines([log], { ...settings, overtimeStartsAfter: 10, labourOtEnabled: false });
        expect([off.regularHours, off.overtimeHours]).toEqual([10, 0]);
    });

    it("hour-split sanity: the fallback is the same function the generators use", () => {
        expect(splitOperatorHours(10, { isWeekend: false, weekendTreatedAs: "OVERTIME", otLimit: 8 }).overtimeHours).toBe(2);
    });
});

describe("I. manual entries follow weekendTreatedAs like the generator", () => {
    it("a holiday wins; a weekend follows the company setting (default OVERTIME); a normal day is normal", () => {
        expect(manualDayTreatment({ isWeekend: true, isHoliday: true }, "NORMAL")).toEqual({ isWeekend: true, weekendTreatedAs: "HOLIDAY" });
        expect(manualDayTreatment({ isWeekend: true, isHoliday: false }, "HOLIDAY")).toEqual({ isWeekend: true, weekendTreatedAs: "HOLIDAY" });
        expect(manualDayTreatment({ isWeekend: true, isHoliday: false }, "NORMAL")).toEqual({ isWeekend: true, weekendTreatedAs: "NORMAL" });
        expect(manualDayTreatment({ isWeekend: true, isHoliday: false }, undefined).weekendTreatedAs).toBe("OVERTIME");
        // a Saturday treated as NORMAL books 8 regular hours, not 8 overtime
        const t = manualDayTreatment({ isWeekend: true, isHoliday: false }, "NORMAL");
        expect(splitOperatorHours(8, { ...t, otLimit: 8 })).toMatchObject({ regularHours: 8, overtimeHours: 0 });
    });
    it("isWeekendDate reads the company weekend day names (array or JSON text)", () => {
        expect(isWeekendDate("2026-06-05", ["Friday", "Saturday"])).toBe(true);  // Friday
        expect(isWeekendDate("2026-06-08", ["Friday", "Saturday"])).toBe(false); // Monday
        expect(isWeekendDate("2026-06-06", '["Friday","Saturday"]')).toBe(true);
        expect(isWeekendDate("2026-06-06", null)).toBe(false);
    });
});

describe("II. monthly rate basis", () => {
    it("FIXED_30 is unchanged, CALENDAR_MONTH divides by the days of the log's month", () => {
        expect(toHourlyRate(9600, "MONTHLY", 8)).toBe(40);
        expect(toHourlyRate(9600, "MONTHLY", 8, { monthlyRateBasis: "FIXED_30", date: "2026-02-10" })).toBe(40);
        expect(toHourlyRate(8960, "MONTHLY", 8, { monthlyRateBasis: "CALENDAR_MONTH", date: "2026-02-10" })).toBe(40); // /28/8
        expect(toHourlyRate(9920, "MONTHLY", 8, { monthlyRateBasis: "CALENDAR_MONTH", date: new Date(2026, 4, 10) })).toBe(40); // /31/8
        expect(toHourlyRate(9600, "MONTHLY", 8, { monthlyRateBasis: "CALENDAR_MONTH" })).toBe(40); // no date -> 30
        expect(toHourlyRate(800, "DAILY", 8, { monthlyRateBasis: "CALENDAR_MONTH", date: "2026-02-10" })).toBe(100);
    });
    it("helpers", () => {
        expect(daysInMonthOf("2024-02-01")).toBe(29);
        expect(daysInMonthOf("2026-04-30")).toBe(30);
        expect(daysInMonthOf("garbage")).toBe(30);
        expect(monthlyDivisor("CALENDAR_MONTH", "2026-01-15")).toBe(31);
        expect(normalizeMonthlyRateBasis("bogus")).toBe("FIXED_30");
    });
    it("timesheet lines are priced per the basis passed in (the timesheet's snapshot)", () => {
        const log = { blockType: "VEHICLE", date: "2026-02-10", vehicleId: 1, workedHours: 8, rateSnapshot: 8960, rentTypeSnapshot: "MONTHLY", vehicle_regNo: "V-1", block_billingCycle: "HOURLY" };
        expect(aggregateLogsIntoLines([log], settings)[0].calculatedAmount).toBeCloseTo(8960 / 30, 6);
        expect(aggregateLogsIntoLines([log], { ...settings, monthlyRateBasis: "CALENDAR_MONTH" })[0].calculatedAmount).toBeCloseTo(320, 6);
    });
    it("invoices use the timesheet snapshot, never the live setting", () => {
        expect(resolveBillingMonthlyBasis({ monthlyRateBasisSnapshot: "CALENDAR_MONTH" }, "FIXED_30")).toBe("CALENDAR_MONTH");
        expect(resolveBillingMonthlyBasis({ monthlyRateBasisSnapshot: null }, "CALENDAR_MONTH")).toBe("CALENDAR_MONTH"); // legacy
        expect(resolveBillingMonthlyBasis({}, undefined)).toBe("FIXED_30");
        expect(resolveBillingFullDayHours({ fullDayHoursSnapshot: 8 }, 10)).toBe(8);
        expect(resolveBillingFullDayHours({ fullDayHoursSnapshot: null, project_fullDayHours: 9 }, 10)).toBe(9);
        expect(resolveBillingFullDayHours({}, 10)).toBe(10);
        expect(timesheetBillingBasisDiffers([{ fullDayHoursSnapshot: 8 }, { fullDayHoursSnapshot: 10 }])).toBe(true);
        expect(timesheetBillingBasisDiffers([{ monthlyRateBasisSnapshot: "FIXED_30" }, { monthlyRateBasisSnapshot: "CALENDAR_MONTH" }])).toBe(true);
        expect(timesheetBillingBasisDiffers([{ fullDayHoursSnapshot: 8 }, { fullDayHoursSnapshot: null }])).toBe(false);
    });
});

describe("III. an unchanged invoice line survives an edit-save (176h x 35.4167)", () => {
    // MONTHLY 8,500 / 30 / 8 = 35.41666.. per hour; 22 days x 8h = 176h -> created total 6233.33
    const line = { description: "Excavator - EX-1", blockType: "VEHICLE", vehicleId: 5, quantity: 176, unitPrice: 35.4167, total: 6233.33, regularHours: 176, overtimeHours: 0, holidayHours: 0, days: 22, billedHours: 176 };

    it("re-multiplying drifts (the bug), the stored total is kept (the fix)", () => {
        expect(roundMoney(computeInvoiceItemTotal(line))).toBe(6233.34);
        expect(findUnchangedLineTotals([line], [line], 0.00005)).toEqual([6233.33]);
    });
    it("values read back from DECIMAL(14,4) columns (strings) still match", () => {
        const stored = { ...line, quantity: "176.0000", unitPrice: "35.4167", total: "6233.33" };
        expect(findUnchangedLineTotals([line], [stored], 0.00005)).toEqual([6233.33]);
    });
    it("a real edit is recomputed", () => {
        expect(findUnchangedLineTotals([{ ...line, unitPrice: 40 }], [line], 0.00005)).toEqual([null]);
        expect(findUnchangedLineTotals([{ ...line, billedHours: 160, quantity: 160 }], [line], 0.00005)).toEqual([null]);
    });
    it("two lines with the same description but different rates are matched one-to-one", () => {
        const a = { description: "Material: Sand", blockType: "MATERIAL", quantity: 2, days: 3, unitPrice: 10, total: 60 };
        const b = { ...a, unitPrice: 12, total: 72 };
        expect(findUnchangedLineTotals([b, a], [a, b])).toEqual([72, 60]);
    });
});

describe("IV(f). a sent / paid / cancelled invoice is locked", () => {
    it("locks on sentAt or status", () => {
        expect(invoiceLockedMessage({ invoiceNumber: "INV-1", status: "GENERATED", sentAt: null })).toBeNull();
        expect(invoiceLockedMessage({ invoiceNumber: "INV-1", status: "DRAFT" })).toBeNull();
        expect(invoiceLockedMessage({ invoiceNumber: "INV-1", status: "GENERATED", sentAt: new Date() })).toMatch(/already been sent/);
        for (const status of ["SENT", "PAID", "CANCELLED"]) {
            expect(invoiceLockedMessage({ invoiceNumber: "INV-1", status }, "deleted")).toMatch(new RegExp(`INV-1 is ${status} and can no longer be deleted`));
        }
    });
});

describe("IV(b). bundle snapshot on the timesheet line + label", () => {
    const log = (over = {}) => ({ blockType: "VEHICLE", date: "2026-06-08", vehicleId: 1, workedHours: 8, rateSnapshot: 100, rentTypeSnapshot: "HOURLY", vehicle_regNo: "V-1", detourBlockId: 9, detour_bundleBilling: 1, detour_bundlePrice: "750.0000", detour_bundleCostPerDay: 500, ...over });
    it("freezes billing flag and price (block price over template default)", () => {
        const [l] = aggregateLogsIntoLines([log()], settings);
        expect(l.bundleBillingSnapshot).toBe(1);
        expect(l.bundlePriceSnapshot).toBe(750);
        const [t] = aggregateLogsIntoLines([log({ detour_bundlePrice: null })], settings);
        expect(t.bundlePriceSnapshot).toBe(500);
        const [n] = aggregateLogsIntoLines([log({ detourBlockId: null })], settings);
        expect(n.bundleBillingSnapshot).toBeNull();
    });
    it("package label is days x price, only when bundle billing is on", () => {
        const g = { bundleBillingSnapshot: 1, bundlePriceSnapshot: "750.0000", _dates: ["2026-06-08", "2026-06-08", "2026-06-09"] };
        expect(bundlePackageLabel(g)).toBe("Package price: 2 days x 750.00 = 1500.00");
        expect(bundlePackageLabel({ ...g, bundleBillingSnapshot: 0 })).toBeNull();
        expect(bundlePackageLabel({ ...g, bundlePriceSnapshot: null })).toBeNull();
    });
});

describe("V. OT-start vs full day", () => {
    it("a project OT-starts-after / full day <= 0 means not set", () => {
        const base = { globalFullDayHours: 10, globalOvertimeStartsAfter: 10 };
        expect(resolveDayHourLimits({ ...base, projectOvertimeStartsAfter: 0 }).otLimit).toBe(10);
        expect(resolveDayHourLimits({ ...base, projectFullDayHours: 0 })).toEqual({ fullDayLimit: 10, otLimit: 10 });
        expect(resolveDayHourLimits({ ...base, projectFullDayHours: 9 })).toEqual({ fullDayLimit: 9, otLimit: 9 });
        expect(resolveDayHourLimits({ ...base, projectFullDayHours: 9, projectOvertimeStartsAfter: 8 })).toEqual({ fullDayLimit: 9, otLimit: 8 });
    });
    it("normalizeProjectOtStart stores 0 / blank as NULL", () => {
        expect(normalizeProjectOtStart(0)).toBeNull();
        expect(normalizeProjectOtStart(-1)).toBeNull();
        expect(normalizeProjectOtStart("")).toBeNull();
        expect(normalizeProjectOtStart(undefined)).toBeNull();
        expect(normalizeProjectOtStart("9")).toBe(9);
    });
});

describe("VI(d). full day + planned OT is capped at 24h", () => {
    it("clampWorkedHours", () => {
        expect(clampWorkedHours(8, 2)).toBe(10);
        expect(clampWorkedHours(10, 20)).toBe(24);
        expect(clampWorkedHours(8, -3)).toBe(8);
        expect(clampWorkedHours(8, undefined)).toBe(8);
    });
    it("assignment save is refused when it would overflow (timed shifts and children included/excluded correctly)", () => {
        expect(findPlannedOvertimeOverflow([{ plannedOvertimeHours: 2 }], 8)).toBeNull();
        expect(findPlannedOvertimeOverflow([{ plannedOvertimeHours: 17 }], 8)).toMatch(/24 hours/);
        expect(findPlannedOvertimeOverflow([{ plannedOvertimeHours: 17, isTimedShift: true }], 8)).toBeNull();
        expect(findPlannedOvertimeOverflow([{ plannedOvertimeHours: 0, detourChildren: [{ plannedOvertimeHours: 20 }] }], 8)).toMatch(/24 hours/);
    });
});
