import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";
import { effectiveRentType, toHourlyRate, normalizeRentType } from "./rent-type-snapshot";
import { aggregateLogsIntoLines } from "./timesheet-helpers";

const settings = { fullDayHours: 8, overtimeStartsAfter: 10, overtimeMultiplier: 1.5, holidayMultiplier: 2.0 };

// A VEHICLE log that was snapshotted as DAILY 800 and whose vehicle has since been edited to HOURLY 100.
const oldDailyLog = (over = {}) => ({
    blockType: "VEHICLE", date: "2026-06-08", vehicleId: 1, operatorId: null, workedHours: 8,
    isHoliday: false, isWeekend: false,
    rateSnapshot: 800, rentTypeSnapshot: "DAILY",
    baseRentAmount: 100, baseRentType: "HOURLY", // the vehicle's CURRENT (edited) values
    defaultRentCycle: "HOURLY", block_billingCycle: "HOURLY",
    vehicle_regNo: "V-1", ...over,
});

describe("rent-type-snapshot helpers", () => {
    it("prefers the snapshot unit when a rate snapshot exists, else the current type", () => {
        expect(effectiveRentType({ rateSnapshot: 800, rentTypeSnapshot: "DAILY", currentRentType: "HOURLY" })).toBe("DAILY");
        expect(effectiveRentType({ rateSnapshot: 800, rentTypeSnapshot: null, currentRentType: "HOURLY" })).toBe("HOURLY");
        // no snapshotted rate -> live rate -> live unit
        expect(effectiveRentType({ rateSnapshot: null, rentTypeSnapshot: "DAILY", currentRentType: "HOURLY" })).toBe("HOURLY");
        expect(effectiveRentType({ rateSnapshot: 1, rentTypeSnapshot: "bogus", currentRentType: "MONTHLY" })).toBe("MONTHLY");
        expect(normalizeRentType(" daily ")).toBe("DAILY");
    });
    it("converts to an hourly equivalent", () => {
        expect(toHourlyRate(800, "DAILY", 8)).toBe(100);
        expect(toHourlyRate(9600, "MONTHLY", 8)).toBe(40);
        expect(toHourlyRate(100, "HOURLY", 8)).toBe(100);
    });
});

describe("timesheet aggregation uses the log's rentTypeSnapshot", () => {
    it("DAILY 800 log is still priced as 800/day (100/h for 8h) after the vehicle becomes HOURLY 100", () => {
        const [line] = aggregateLogsIntoLines([oldDailyLog()], settings);
        expect(line.calculatedAmount).toBe(800);          // NOT 800 * 8 = 6400
        expect(line.rateSnapshot).toBe(800);
        expect(line.rentTypeSnapshot).toBe("DAILY");       // carried onto timesheet_lines
    });

    it("also holds for a vehicle+operator log and for the DAILY billing cycle", () => {
        const lines = aggregateLogsIntoLines(
            [oldDailyLog({ operatorId: 5, hourlyRate: 50, operator_name: "Op", block_billingCycle: "DAILY" })], settings);
        const v = lines.find(l => l.blockType === "VEHICLE");
        expect(v.calculatedAmount).toBe(800);
        expect(v.rentTypeSnapshot).toBe("DAILY");
        expect(lines.find(l => l.blockType === "OPERATOR").rentTypeSnapshot).toBeUndefined();
    });

    it("MONTHLY snapshot beats a changed vehicle type", () => {
        const [line] = aggregateLogsIntoLines([oldDailyLog({ rateSnapshot: 9600, rentTypeSnapshot: "MONTHLY", baseRentType: "DAILY" })], settings);
        expect(line.calculatedAmount).toBe(320);           // 9600 / 30 / 8 = 40 per hour, x 8h
    });

    it("NULL snapshot falls back to the vehicle's current baseRentType (legacy behaviour)", () => {
        const [daily] = aggregateLogsIntoLines([oldDailyLog({ rentTypeSnapshot: null, baseRentType: "DAILY" })], settings);
        expect(daily.calculatedAmount).toBe(800);
        expect(daily.rentTypeSnapshot).toBe("DAILY");      // line freezes the effective unit
        const [hourly] = aggregateLogsIntoLines([oldDailyLog({ rentTypeSnapshot: null, baseRentType: "HOURLY" })], settings);
        expect(hourly.calculatedAmount).toBe(6400);        // old (wrong-by-design for this data) behaviour preserved for NULL rows
        expect(hourly.rentTypeSnapshot).toBe("HOURLY");
    });

    it("no snapshotted rate: live baseRentAmount is priced in the live unit even if a unit was stored", () => {
        const [line] = aggregateLogsIntoLines([oldDailyLog({ rateSnapshot: null, rentTypeSnapshot: "DAILY", baseRentAmount: 100, baseRentType: "HOURLY" })], settings);
        expect(line.calculatedAmount).toBe(800);           // 8h * 100/h
        expect(line.rentTypeSnapshot).toBe("HOURLY");
    });

    it("non-operator VEHICLE path (separate code path) honours the snapshot too", () => {
        const [line] = aggregateLogsIntoLines([oldDailyLog({ operatorId: null })], settings);
        expect(line.blockType).toBe("VEHICLE");
        expect(line.calculatedAmount).toBe(800);
    });
});

// invoice-helpers pulls timesheet_lines through dbTenant; mock it with a snapshot-carrying line.
vi.mock("@/app/lib/db", () => ({ dbTenant: vi.fn() }));

describe("invoice aggregation uses timesheet_lines.rentTypeSnapshot", async () => {
    const { dbTenant } = await import("@/app/lib/db");
    const { fetchAndAggregateTimesheetLines } = await import("./invoice-helpers");
    const line = (over = {}) => ({
        id: 1, blockType: "VEHICLE", vehicleId: 1, vehicleCode: "V-1", date: "2026-06-08",
        regularHours: 8, overtimeHours: 0, holidayHours: 0, billedHours: 8, calculatedAmount: 800,
        rateSnapshot: 800, rentTypeSnapshot: "DAILY",
        baseRentType: "HOURLY", vehicleBaseRent: 100, // vehicle edited to HOURLY 100 after the fact
        ...over,
    });
    const opts = { fullDayHours: 8, overtimeMultiplier: 1.5, holidayMultiplier: 2 };

    it("unit price is 100/h (800/8), not 800/h, after the vehicle becomes HOURLY", async () => {
        dbTenant.mockResolvedValueOnce([[line()]]);
        const { invoiceItemsData, totalInvoiceAmount } = await fetchAndAggregateTimesheetLines([1], opts);
        expect(invoiceItemsData[0].unitPrice).toBe(100);
        expect(totalInvoiceAmount).toBe(800);
    });

    it("NULL snapshot falls back to the vehicle's current type", async () => {
        dbTenant.mockResolvedValueOnce([[line({ rentTypeSnapshot: null, baseRentType: "DAILY" })]]);
        const { invoiceItemsData } = await fetchAndAggregateTimesheetLines([1], opts);
        expect(invoiceItemsData[0].unitPrice).toBe(100);
        dbTenant.mockResolvedValueOnce([[line({ rentTypeSnapshot: null, baseRentType: "HOURLY" })]]);
        const r2 = await fetchAndAggregateTimesheetLines([1], opts);
        expect(r2.invoiceItemsData[0].unitPrice).toBe(800);
    });

    it("same rate number in two different units is NOT merged into one invoice line", async () => {
        dbTenant.mockResolvedValueOnce([[
            line({ id: 1, rateSnapshot: 800, rentTypeSnapshot: "DAILY" }),
            line({ id: 2, date: "2026-06-09", rateSnapshot: 800, rentTypeSnapshot: "HOURLY", calculatedAmount: 6400 }),
        ]]);
        const { invoiceItemsData } = await fetchAndAggregateTimesheetLines([1], opts);
        expect(invoiceItemsData.map(i => i.unitPrice).sort((a, b) => a - b)).toEqual([100, 800]);
    });
});

describe("vehicle-report / project report sources read the snapshot", () => {
    const read = (p) => fs.readFileSync(path.resolve(__dirname, "../../..", p), "utf8");
    it("vehicle-report selects dtl.rentTypeSnapshot and converts via effectiveRentType", () => {
        const s = read("src/app/api/reports/vehicle-report/route.js");
        expect(s).toContain("dtl.rentTypeSnapshot");
        expect(s).toMatch(/effectiveRentType\(\{[^}]*rentTypeSnapshot: r\.rentTypeSnapshot/);
    });
    it("project report SQL prefers dtl.rentTypeSnapshot over v.baseRentType", () => {
        const s = read("src/app/api/reports/project/route.js");
        expect(s).toContain("THEN dtl.rentTypeSnapshot ELSE v.baseRentType END");
    });
});
