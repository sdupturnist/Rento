import { describe, it, expect } from "vitest";
import { allocationsOverlap, dateRangesOverlap } from "./availability";

// No weekend days configured for these tests unless a case specifically needs one.
const NO_WEEKENDS = [];

function legacy(startDate, endDate, includeWeekends = true) {
    return { startDate, endDate, includeWeekends, shiftOptions: null };
}

function timed(dateStr, shiftStartTime, shiftDurationHours, includeWeekends = true) {
    return {
        startDate: dateStr,
        endDate: dateStr,
        includeWeekends,
        shiftOptions: { shiftStartTime, shiftDurationHours },
    };
}

describe("availability - allocationsOverlap (legacy vs legacy, unchanged behavior)", () => {
    it("flags overlapping date ranges", () => {
        const a = legacy("2026-07-18", "2026-07-20");
        const b = legacy("2026-07-19", "2026-07-22");
        expect(allocationsOverlap(a, b, NO_WEEKENDS)).toBe(true);
    });

    it("does not flag non-overlapping date ranges", () => {
        const a = legacy("2026-07-18", "2026-07-20");
        const b = legacy("2026-07-21", "2026-07-25");
        expect(allocationsOverlap(a, b, NO_WEEKENDS)).toBe(false);
    });
});

describe("availability - allocationsOverlap (timed vs timed, precise interval)", () => {
    it("does NOT flag back-to-back same-day shifts as conflicting", () => {
        const morning = timed("2026-07-18", "06:00", 8); // 06:00-14:00
        const evening = timed("2026-07-18", "14:00", 8); // 14:00-22:00
        expect(allocationsOverlap(morning, evening, NO_WEEKENDS)).toBe(false);
    });

    it("flags genuinely overlapping same-day shifts", () => {
        const a = timed("2026-07-18", "06:00", 8); // 06:00-14:00
        const b = timed("2026-07-18", "13:00", 8); // 13:00-21:00
        expect(allocationsOverlap(a, b, NO_WEEKENDS)).toBe(true);
    });

    it("does not flag two non-overlapping shifts on the same day (the original multi-shift ask)", () => {
        const day = timed("2026-07-18", "06:00", 6); // 06:00-12:00
        const evening = timed("2026-07-18", "18:00", 6); // 18:00-00:00
        expect(allocationsOverlap(day, evening, NO_WEEKENDS)).toBe(false);
    });

    it("flags an overnight shift against a next-morning shift that starts before it ends", () => {
        const overnight = timed("2026-07-18", "22:00", 8); // 22:00 Jul18 - 06:00 Jul19
        const nextMorning = timed("2026-07-19", "04:00", 4); // 04:00-08:00 Jul19
        expect(allocationsOverlap(overnight, nextMorning, NO_WEEKENDS)).toBe(true);
    });

    it("does not flag an overnight shift against a shift starting exactly when it ends", () => {
        const overnight = timed("2026-07-18", "22:00", 8); // ends 06:00 Jul19
        const morning = timed("2026-07-19", "06:00", 4); // starts 06:00 Jul19
        expect(allocationsOverlap(overnight, morning, NO_WEEKENDS)).toBe(false);
    });

    it("checks recurring multi-day timed ranges night-by-night, not as one block", () => {
        // A nightly 22:00-06:00 shift over 3 nights...
        const nightly = { startDate: "2026-07-18", endDate: "2026-07-20", includeWeekends: true, shiftOptions: { shiftStartTime: "22:00", shiftDurationHours: 8 } };
        // ...vs a daily 06:00-14:00 shift over the same date range: never overlaps, even
        // though the date ranges fully coincide.
        const daytime = { startDate: "2026-07-18", endDate: "2026-07-20", includeWeekends: true, shiftOptions: { shiftStartTime: "06:00", shiftDurationHours: 8 } };
        expect(allocationsOverlap(nightly, daytime, NO_WEEKENDS)).toBe(false);
    });

    it("flags recurring multi-day timed ranges when their nightly windows actually overlap", () => {
        const nightly = { startDate: "2026-07-18", endDate: "2026-07-20", includeWeekends: true, shiftOptions: { shiftStartTime: "22:00", shiftDurationHours: 8 } };
        const lateEvening = { startDate: "2026-07-18", endDate: "2026-07-20", includeWeekends: true, shiftOptions: { shiftStartTime: "20:00", shiftDurationHours: 4 } }; // 20:00-00:00
        expect(allocationsOverlap(nightly, lateEvening, NO_WEEKENDS)).toBe(true);
    });
});

describe("availability - allocationsOverlap (timed vs legacy, conservative fallback)", () => {
    it("flags a timed shift against a legacy block sharing its start day", () => {
        const shift = timed("2026-07-18", "06:00", 8);
        const legacyBlock = legacy("2026-07-18", "2026-07-18");
        expect(allocationsOverlap(shift, legacyBlock, NO_WEEKENDS)).toBe(true);
    });

    it("flags an overnight shift against a legacy block on its spillover (next) day", () => {
        const overnightShift = timed("2026-07-18", "22:00", 8); // touches Jul18 and Jul19
        const legacyNextDay = legacy("2026-07-19", "2026-07-19");
        expect(allocationsOverlap(overnightShift, legacyNextDay, NO_WEEKENDS)).toBe(true);
    });

    it("does not flag a timed shift against a legacy block on an untouched day", () => {
        const shift = timed("2026-07-18", "06:00", 8); // same-day shift, touches only Jul18
        const legacyOtherDay = legacy("2026-07-19", "2026-07-19");
        expect(allocationsOverlap(shift, legacyOtherDay, NO_WEEKENDS)).toBe(false);
    });
});

describe("availability - dateRangesOverlap (plain calendar overlap, used for sibling-shift weekend consistency)", () => {
    it("flags overlapping ranges", () => {
        expect(dateRangesOverlap("2026-07-18", "2026-07-20", "2026-07-19", "2026-07-22")).toBe(true);
    });

    it("flags same-day ranges (two back-to-back shifts on one day)", () => {
        expect(dateRangesOverlap("2026-07-18", "2026-07-18", "2026-07-18", "2026-07-18")).toBe(true);
    });

    it("does not flag non-overlapping ranges", () => {
        expect(dateRangesOverlap("2026-07-18", "2026-07-20", "2026-07-21", "2026-07-25")).toBe(false);
    });

    it("flags adjacent-but-touching ranges as overlapping (inclusive boundaries)", () => {
        expect(dateRangesOverlap("2026-07-18", "2026-07-20", "2026-07-20", "2026-07-22")).toBe(true);
    });
});
