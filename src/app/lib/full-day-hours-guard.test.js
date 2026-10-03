import { describe, it, expect } from "vitest";
import { positiveFullDayHours } from "./hour-split";
import { toHourlyRate } from "./rent-type-snapshot";
import { aggregateLogsIntoLines } from "./timesheet-helpers";

describe("fullDayHours = 0 guard (audit #4)", () => {
    it("positiveFullDayHours keeps valid values and replaces 0/NaN/negative/blank by 8", () => {
        expect(positiveFullDayHours(9)).toBe(9);
        expect(positiveFullDayHours("10")).toBe(10);
        expect(positiveFullDayHours(7.5)).toBe(7.5);
        expect(positiveFullDayHours(0)).toBe(8);
        expect(positiveFullDayHours(null)).toBe(8);
        expect(positiveFullDayHours(undefined)).toBe(8);
        expect(positiveFullDayHours(NaN)).toBe(8);
        expect(positiveFullDayHours(-3)).toBe(8);
        expect(positiveFullDayHours("")).toBe(8);
    });

    it("toHourlyRate no longer returns Infinity/NaN for a stored 0, and is unchanged for valid hours", () => {
        expect(toHourlyRate(800, "DAILY", 0)).toBe(100);
        expect(toHourlyRate(24000, "MONTHLY", 0)).toBe(100);
        expect(Number.isFinite(toHourlyRate(800, "DAILY", NaN))).toBe(true);
        expect(toHourlyRate(800, "DAILY", 8)).toBe(100);
        expect(toHourlyRate(800, "DAILY", 10)).toBe(80);
        expect(toHourlyRate(24000, "MONTHLY", 10)).toBe(80);
        expect(toHourlyRate(55, "HOURLY", 0)).toBe(55);
    });

    const log = { blockType: "VEHICLE", date: "2026-06-08", vehicleId: 1, workedHours: 11, isHoliday: false, isWeekend: false, baseRentAmount: 800, baseRentType: "DAILY", defaultRentCycle: "DAILY", block_billingCycle: "DAILY", vehicle_regNo: "V-1" };
    const settings = { overtimeStartsAfter: undefined, overtimeMultiplier: 1.5, holidayMultiplier: 2 };

    it("aggregateLogsIntoLines with fullDayHours 0 gives finite amounts equal to the default-8 result", () => {
        const zero = aggregateLogsIntoLines([log], { ...settings, fullDayHours: 0 });
        const eight = aggregateLogsIntoLines([log], { ...settings, fullDayHours: 8 });
        expect(Number.isFinite(zero[0].calculatedAmount)).toBe(true);
        expect(zero[0].calculatedAmount).toBe(eight[0].calculatedAmount);
        expect(eight[0].calculatedAmount).toBe(800 + 3 * 100);
    });

    it("valid fullDayHours is untouched (10h day: 11 worked = 1 day + 1h)", () => {
        const r = aggregateLogsIntoLines([log], { ...settings, fullDayHours: 10 });
        expect(r[0].calculatedAmount).toBe(800 + 1 * 80);
    });
});
