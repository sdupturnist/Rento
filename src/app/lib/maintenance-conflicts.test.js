import { describe, it, expect, vi } from "vitest";

vi.mock("@/app/lib/db", () => ({ dbTenant: vi.fn() }));

import { maintenanceConflictWindow, maintenanceNeedsConflictCheck } from "./maintenance-conflicts";

const NOW = new Date(2026, 6, 10); // 2026-07-10 local

describe("maintenanceConflictWindow", () => {
    it("finished records never conflict", () => {
        expect(maintenanceConflictWindow({ status: "COMPLETED", startDate: "2026-07-01", endDate: "2026-07-02" }, NOW)).toBeNull();
        expect(maintenanceConflictWindow({ status: "CANCELLED", startDate: "2026-07-01" }, NOW)).toBeNull();
    });
    it("scheduled record without end date is a single day", () => {
        expect(maintenanceConflictWindow({ status: "SCHEDULED", startDate: "2026-07-20" }, NOW)).toEqual({ start: "2026-07-20", end: "2026-07-20" });
    });
    it("open-ended in-progress record covers at least today", () => {
        expect(maintenanceConflictWindow({ status: "IN_PROGRESS", startDate: "2026-07-01" }, NOW)).toEqual({ start: "2026-07-01", end: "2026-07-10" });
    });
    it("uses an explicit end date", () => {
        expect(maintenanceConflictWindow({ status: "IN_PROGRESS", startDate: "2026-07-01", endDate: "2026-07-15" }, NOW)).toEqual({ start: "2026-07-01", end: "2026-07-15" });
    });
});

describe("maintenanceNeedsConflictCheck", () => {
    const existing = { status: "SCHEDULED", startDate: "2026-07-20", endDate: null };
    it("skips description-only edits", () => {
        expect(maintenanceNeedsConflictCheck(existing, { ...existing })).toBe(false);
    });
    it("checks a status change into a live state", () => {
        expect(maintenanceNeedsConflictCheck(existing, { ...existing, status: "IN_PROGRESS" })).toBe(true);
    });
    it("checks moved dates", () => {
        expect(maintenanceNeedsConflictCheck(existing, { ...existing, startDate: "2026-07-22" })).toBe(true);
    });
    it("never checks completing", () => {
        expect(maintenanceNeedsConflictCheck({ ...existing, status: "IN_PROGRESS" }, { ...existing, status: "COMPLETED", endDate: "2026-07-21" })).toBe(false);
    });
});
