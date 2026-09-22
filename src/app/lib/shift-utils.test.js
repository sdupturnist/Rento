import { describe, it, expect } from "vitest";
import {
    isValidShiftDuration,
    isValidShiftTimeString,
    computeShiftStartAt,
    computeShiftEndAt,
    shiftInterval,
    intervalsOverlap,
    formatShiftLabel,
    extractShiftLabel,
    MAX_SHIFT_DURATION_HOURS,
} from "./shift-utils";

describe("shift-utils - duration/time validation", () => {
    it("accepts durations strictly between 0 and 24", () => {
        expect(isValidShiftDuration(0.5)).toBe(true);
        expect(isValidShiftDuration(8)).toBe(true);
        expect(isValidShiftDuration(24)).toBe(true);
    });

    it("rejects zero, negative, non-numeric, and > 24 durations", () => {
        expect(isValidShiftDuration(0)).toBe(false);
        expect(isValidShiftDuration(-2)).toBe(false);
        expect(isValidShiftDuration("abc")).toBe(false);
        expect(isValidShiftDuration(24.01)).toBe(false);
        expect(isValidShiftDuration(undefined)).toBe(false);
    });

    it("MAX_SHIFT_DURATION_HOURS is 24", () => {
        expect(MAX_SHIFT_DURATION_HOURS).toBe(24);
    });

    it("accepts HH:MM and HH:MM:SS time strings", () => {
        expect(isValidShiftTimeString("22:00")).toBe(true);
        expect(isValidShiftTimeString("06:30:00")).toBe(true);
        expect(isValidShiftTimeString("00:00")).toBe(true);
        expect(isValidShiftTimeString("23:59:59")).toBe(true);
    });

    it("rejects malformed or out-of-range time strings", () => {
        expect(isValidShiftTimeString("24:00")).toBe(false);
        expect(isValidShiftTimeString("12:60")).toBe(false);
        expect(isValidShiftTimeString("not-a-time")).toBe(false);
        expect(isValidShiftTimeString(null)).toBe(false);
        expect(isValidShiftTimeString(undefined)).toBe(false);
    });
});

describe("shift-utils - computeShiftStartAt / computeShiftEndAt", () => {
    it("combines a date string and time string into a local datetime", () => {
        const startAt = computeShiftStartAt("2026-07-18", "22:00");
        expect(startAt.getFullYear()).toBe(2026);
        expect(startAt.getMonth()).toBe(6); // 0-indexed: July
        expect(startAt.getDate()).toBe(18);
        expect(startAt.getHours()).toBe(22);
        expect(startAt.getMinutes()).toBe(0);
    });

    it("supports HH:MM:SS input", () => {
        const startAt = computeShiftStartAt("2026-07-18", "06:30:15");
        expect(startAt.getHours()).toBe(6);
        expect(startAt.getMinutes()).toBe(30);
        expect(startAt.getSeconds()).toBe(15);
    });

    it("computeShiftEndAt adds duration in hours, staying same-day for a same-day shift", () => {
        const startAt = computeShiftStartAt("2026-07-18", "06:00");
        const endAt = computeShiftEndAt(startAt, 8);
        expect(endAt.getDate()).toBe(18);
        expect(endAt.getHours()).toBe(14);
    });

    it("computeShiftEndAt rolls into the next calendar day for an overnight shift", () => {
        const startAt = computeShiftStartAt("2026-07-18", "22:00");
        const endAt = computeShiftEndAt(startAt, 8);
        expect(endAt.getDate()).toBe(19);
        expect(endAt.getHours()).toBe(6);
    });
});

describe("shift-utils - shiftInterval", () => {
    it("flags isOvernight=false for a shift that starts and ends on the same day", () => {
        const { startAt, endAt, isOvernight } = shiftInterval("2026-07-18", "06:00", 8);
        expect(isOvernight).toBe(false);
        expect(startAt.getDate()).toBe(18);
        expect(endAt.getDate()).toBe(18);
    });

    it("flags isOvernight=true for a shift crossing midnight", () => {
        const { startAt, endAt, isOvernight } = shiftInterval("2026-07-18", "22:00", 8);
        expect(isOvernight).toBe(true);
        expect(startAt.getDate()).toBe(18);
        expect(endAt.getDate()).toBe(19);
    });

    it("a full 24h shift starting at midnight ends exactly at next midnight (not overnight by date-diff of 1, still flagged)", () => {
        const { startAt, endAt, isOvernight } = shiftInterval("2026-07-18", "00:00", 24);
        expect(startAt.getDate()).toBe(18);
        expect(endAt.getDate()).toBe(19);
        expect(endAt.getHours()).toBe(0);
        expect(isOvernight).toBe(true);
    });
});

describe("shift-utils - intervalsOverlap (strict, end-exclusive)", () => {
    it("does NOT flag back-to-back shifts as overlapping", () => {
        const shiftA = shiftInterval("2026-07-18", "06:00", 8); // 06:00-14:00
        const shiftB = shiftInterval("2026-07-18", "14:00", 8); // 14:00-22:00
        expect(intervalsOverlap(shiftA.startAt, shiftA.endAt, shiftB.startAt, shiftB.endAt)).toBe(false);
    });

    it("flags genuinely overlapping shifts", () => {
        const shiftA = shiftInterval("2026-07-18", "06:00", 8); // 06:00-14:00
        const shiftB = shiftInterval("2026-07-18", "13:00", 8); // 13:00-21:00
        expect(intervalsOverlap(shiftA.startAt, shiftA.endAt, shiftB.startAt, shiftB.endAt)).toBe(true);
    });

    it("flags an overnight shift as overlapping a next-morning shift that starts before it ends", () => {
        const overnight = shiftInterval("2026-07-18", "22:00", 8); // 22:00 Jul18 - 06:00 Jul19
        const nextMorning = shiftInterval("2026-07-19", "04:00", 4); // 04:00-08:00 Jul19
        expect(intervalsOverlap(overnight.startAt, overnight.endAt, nextMorning.startAt, nextMorning.endAt)).toBe(true);
    });

    it("does not flag an overnight shift against a shift that starts exactly when it ends", () => {
        const overnight = shiftInterval("2026-07-18", "22:00", 8); // ends 06:00 Jul19
        const morning = shiftInterval("2026-07-19", "06:00", 4); // starts 06:00 Jul19
        expect(intervalsOverlap(overnight.startAt, overnight.endAt, morning.startAt, morning.endAt)).toBe(false);
    });
});

describe("shift-utils - formatShiftLabel", () => {
    it("formats a same-day shift with no day offset", () => {
        const startAt = computeShiftStartAt("2026-07-18", "06:00");
        expect(formatShiftLabel(startAt, 8)).toBe("06:00 AM–02:00 PM");
    });

    it("formats an overnight shift with a (+1) day offset", () => {
        const startAt = computeShiftStartAt("2026-07-18", "22:00");
        expect(formatShiftLabel(startAt, 8)).toBe("10:00 PM–06:00 AM (+1)");
    });
});

describe("shift-utils - extractShiftLabel", () => {
    it("pulls the shift range back out of a vehicle resourceNameSnapshot", () => {
        expect(extractShiftLabel("DXB-K1122 [08:00–16:00]")).toBe("08:00–16:00");
    });

    it("pulls the shift range out of an operator resourceNameSnapshot with a vehicle suffix", () => {
        expect(extractShiftLabel("Dinesh Perera (on DXB-K1122) [16:00–08:00 (+1)]")).toBe("16:00–08:00 (+1)");
    });

    it("pulls a 12-hour AM/PM shift range out of a snapshot (current formatShiftLabel format)", () => {
        expect(extractShiftLabel("DXB-K1122 [08:00 AM–04:00 PM]")).toBe("08:00 AM–04:00 PM");
    });

    it("pulls a 12-hour AM/PM overnight shift range with a (+1) day offset", () => {
        expect(extractShiftLabel("Dinesh Perera (on DXB-K1122) [04:00 PM–08:00 AM (+1)]")).toBe("04:00 PM–08:00 AM (+1)");
    });

    it("returns null for a snapshot with no shift suffix", () => {
        expect(extractShiftLabel("DXB-K1122")).toBeNull();
    });

    it("returns null for null/undefined input", () => {
        expect(extractShiftLabel(null)).toBeNull();
        expect(extractShiftLabel(undefined)).toBeNull();
    });
});
