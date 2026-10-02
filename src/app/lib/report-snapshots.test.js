import { describe, it, expect } from "vitest";
import { getStoredHourBuckets, getRowHourlyRate, priceHours } from "./report-snapshots";

describe("getStoredHourBuckets", () => {
    it("uses stored buckets of a standalone operator/labour row", () => {
        expect(getStoredHourBuckets({ workedHours: 10, regularHours: "8.00", overtimeHours: "2.00", holidayHours: "0.00" }))
            .toEqual({ regularHours: 8, overtimeHours: 2, holidayHours: 0 });
    });
    it("uses operator* columns for a riding operator on a VEHICLE row", () => {
        const row = { workedHours: 10, regularHours: 10, overtimeHours: 0, holidayHours: 0, operatorRegularHours: 0, operatorOvertimeHours: 0, operatorHolidayHours: 10 };
        expect(getStoredHourBuckets(row, { ridingOperator: true })).toEqual({ regularHours: 0, overtimeHours: 0, holidayHours: 10 });
    });
    it("returns null (live fallback) for NULL or all-zero buckets on a worked row", () => {
        expect(getStoredHourBuckets({ workedHours: 8, operatorRegularHours: null, operatorOvertimeHours: null, operatorHolidayHours: null }, { ridingOperator: true })).toBeNull();
        expect(getStoredHourBuckets({ workedHours: 8, regularHours: 0, overtimeHours: 0, holidayHours: 0 })).toBeNull();
    });
    it("accepts an all-zero row with zero worked hours", () => {
        expect(getStoredHourBuckets({ workedHours: 0, regularHours: 0, overtimeHours: 0, holidayHours: 0 })).toEqual({ regularHours: 0, overtimeHours: 0, holidayHours: 0 });
    });
});

describe("getRowHourlyRate", () => {
    it("prefers the stored snapshot over today's rate", () => {
        expect(getRowHourlyRate({ rateSnapshot: "20.00" }, { liveRate: 35 })).toBe(20);
        expect(getRowHourlyRate({ operatorRateSnapshot: "15.00", rateSnapshot: "800" }, { ridingOperator: true, liveRate: 35 })).toBe(15);
    });
    it("keeps a stored 0 snapshot (not the live rate)", () => {
        expect(getRowHourlyRate({ rateSnapshot: 0 }, { liveRate: 35 })).toBe(0);
    });
    it("falls back to the live rate only when the snapshot is NULL", () => {
        expect(getRowHourlyRate({ rateSnapshot: null }, { liveRate: 35 })).toBe(35);
        expect(getRowHourlyRate({}, { ridingOperator: true, liveRate: 35 })).toBe(35);
    });
});

describe("priceHours", () => {
    it("applies OT and holiday multipliers", () => {
        expect(priceHours({ regularHours: 8, overtimeHours: 2, holidayHours: 1 }, 10, 1.5, 2)).toBe(80 + 30 + 20);
    });
});
