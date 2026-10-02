import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const {
    zonedDateStr,
    zonedLocalNoon,
    buildDueWindows,
    collapseWindows,
    retryDelayMs,
    isInBackoff,
    orderJobs,
} = require("../../../RENT_CRON/schedule-utils.js");

const TZ = "Asia/Dubai"; // UTC+4
const dailyJob = { jobKey: "daily_time_logs", frequencyMinutes: 1440, startMinuteOfDay: 0, runOnMissedWindows: true };
const hourlyJob = { jobKey: "assignment_auto_complete", frequencyMinutes: 60, startMinuteOfDay: 0, runOnMissedWindows: false };

describe("zonedDateStr / zonedLocalNoon", () => {
    it("uses the business calendar date, not the UTC date", () => {
        // 2026-10-01 21:30Z is already 2026-10-02 01:30 in Dubai
        expect(zonedDateStr(new Date("2026-10-01T21:30:00Z"), TZ)).toBe("2026-10-02");
        expect(zonedDateStr(new Date("2026-10-01T21:30:00Z"), "UTC")).toBe("2026-10-01");
    });
    it("zonedLocalNoon yields a local-noon Date on that calendar day", () => {
        const d = zonedLocalNoon(new Date("2026-10-01T21:30:00Z"), TZ);
        expect([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()]).toEqual([2026, 10, 2, 12]);
    });
});

describe("buildDueWindows", () => {
    // 00:00 Dubai on 2026-10-02 == 2026-10-01T20:00:00Z
    const midnight = new Date("2026-10-01T20:00:00Z");

    it("returns the due window once, then nothing after it succeeded (no 10s re-run)", () => {
        const first = buildDueWindows(hourlyJob, null, midnight, TZ, null);
        expect(first).toHaveLength(1);
        const jobRun = { lastWindowStart: first[0].windowStart.toISOString() };
        // 10 seconds later the poll lands in the same minute
        expect(buildDueWindows(hourlyJob, null, midnight, TZ, jobRun)).toHaveLength(0);
    });

    it("a failed job (no lastWindowStart advance) still reports its window so it can retry", () => {
        expect(buildDueWindows(hourlyJob, null, midnight, TZ, { failures: 3 })).toHaveLength(1);
    });

    it("catches up each missed day for the daily job after a >24h outage", () => {
        const last = new Date("2026-09-28T20:00:00Z"); // last success: 2026-09-29 00:00 Dubai
        const now = new Date("2026-10-01T21:00:00Z"); // 2026-10-02 01:00 Dubai
        const windows = buildDueWindows(dailyJob, null, now, TZ, { lastWindowStart: last.toISOString() });
        const days = collapseWindows(dailyJob, windows, TZ).map((w) => zonedDateStr(w.windowStart, TZ));
        expect(days).toEqual(["2026-09-30", "2026-10-01", "2026-10-02"]);
    });

    it("falls back to the global lastSuccessfulRunAt when the job has no own anchor", () => {
        const windows = buildDueWindows(dailyJob, { lastSuccessfulRunAt: "2026-09-30T20:00:00Z" }, new Date("2026-10-01T21:00:00Z"), TZ, null);
        expect(windows).toHaveLength(1); // only 2026-10-02 00:00 Dubai is after the anchor
    });

    it("caps the look-back for very long outages", () => {
        const windows = buildDueWindows(dailyJob, null, new Date("2026-10-01T21:00:00Z"), TZ, { lastWindowStart: "2020-01-01T00:00:00Z" });
        expect(windows.length).toBeLessThanOrEqual(63);
        expect(windows.length).toBeGreaterThan(55);
    });
});

describe("collapseWindows", () => {
    it("keeps only the latest window for non-time-log jobs (no N duplicate expiry emails)", () => {
        const job = { jobKey: "expiry_email_reminders" };
        const ws = [1, 2, 3].map((i) => ({ windowStart: new Date(Date.UTC(2026, 9, i)) }));
        expect(collapseWindows(job, ws, TZ)).toEqual([ws[2]]);
    });
    it("keeps one window per calendar day for the time-log job", () => {
        const ws = [0, 1, 2].map((h) => ({ windowStart: new Date(Date.UTC(2026, 9, 1, 20 + h)) })); // 00:00,01:00,02:00 Dubai same day
        expect(collapseWindows({ jobKey: "daily_time_logs" }, ws, TZ)).toHaveLength(1);
    });
});

describe("retry / ordering", () => {
    it("backs off exponentially with a cap", () => {
        expect(retryDelayMs(1)).toBe(30000);
        expect(retryDelayMs(2)).toBe(60000);
        expect(retryDelayMs(50)).toBe(30 * 60 * 1000);
    });
    it("isInBackoff respects nextRetryAt", () => {
        const now = new Date("2026-10-02T00:00:00Z");
        expect(isInBackoff({ nextRetryAt: "2026-10-02T00:01:00Z" }, now)).toBe(true);
        expect(isInBackoff({ nextRetryAt: "2026-10-01T23:59:00Z" }, now)).toBe(false);
        expect(isInBackoff(null, now)).toBe(false);
    });
    it("runs time logs before assignment auto-complete", () => {
        const sorted = orderJobs([
            { job: { jobKey: "assignment_auto_complete" } },
            { job: { jobKey: "expiry_email_reminders" } },
            { job: { jobKey: "daily_time_logs" } },
        ]).map((e) => e.job.jobKey);
        expect(sorted).toEqual(["daily_time_logs", "assignment_auto_complete", "expiry_email_reminders"]);
    });
});
