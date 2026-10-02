import { describe, it, expect, vi, beforeEach } from "vitest";

const dbTenantMock = vi.fn();
vi.mock("@/app/lib/db", () => ({ dbTenant: (...a) => dbTenantMock(...a) }));

import {
    peakQuantityInRange,
    checkMaterialAvailability,
    checkLabourAvailability,
    validateAssignmentBlocks,
    withAvailabilityExecutor,
} from "./availability";

const row = (quantity, startDate, endDate, id = 1) => ({
    blockId: id, quantity, assignmentId: 100 + id, assignmentCode: `ASG-${id}`, companyName: "Acme", projectName: "P", startDate, endDate, blockPosition: 1,
});

describe("peakQuantityInRange (per-day peak, not a running total)", () => {
    it("two non-overlapping weeks of 6 never coexist: peak is 6", () => {
        const items = [
            { startDate: "2026-07-01", endDate: "2026-07-07", quantity: 6 },
            { startDate: "2026-07-08", endDate: "2026-07-14", quantity: 6 },
        ];
        expect(peakQuantityInRange("2026-07-01", "2026-07-14", items).peak).toBe(6);
    });
    it("overlapping bookings add up only on the shared days", () => {
        const items = [
            { startDate: "2026-07-01", endDate: "2026-07-07", quantity: 6 },
            { startDate: "2026-07-05", endDate: "2026-07-10", quantity: 3 },
        ];
        const r = peakQuantityInRange("2026-07-01", "2026-07-14", items);
        expect(r.peak).toBe(9);
        expect(r.peakDay).toBe("2026-07-05");
        expect(r.onPeakDay).toHaveLength(2);
    });
    it("only counts days inside the requested range", () => {
        const items = [{ startDate: "2026-06-01", endDate: "2026-07-02", quantity: 8 }];
        expect(peakQuantityInRange("2026-07-10", "2026-07-12", items).peak).toBe(0);
    });
});

describe("checkMaterialAvailability / checkLabourAvailability", () => {
    beforeEach(() => dbTenantMock.mockReset());

    function mockDb(total, rows) {
        dbTenantMock.mockImplementation(async (sql) => {
            if (/SELECT totalQuantity/.test(sql)) return [[{ totalQuantity: total }]];
            return [rows];
        });
    }

    it("accepts a request spanning two separate 6-unit bookings on stock 10 (the owner's case)", async () => {
        mockDb(10, [row(6, "2026-07-01", "2026-07-07", 1), row(6, "2026-07-08", "2026-07-14", 2)]);
        const r = await checkMaterialAvailability(1, "2026-07-01", "2026-07-14", 4);
        expect(r.available).toBe(true);
        expect(r.availableQuantity).toBe(4);
        expect(r.committedQuantity).toBe(6);
    });
    it("rejects when the request exceeds stock on the busiest day", async () => {
        mockDb(10, [row(6, "2026-07-01", "2026-07-07", 1)]);
        const r = await checkMaterialAvailability(1, "2026-07-03", "2026-07-04", 5);
        expect(r.available).toBe(false);
        expect(r.contributors).toHaveLength(1);
    });
    it("counts another block of the same payload on a shared day (peers)", async () => {
        mockDb(10, [row(4, "2026-07-01", "2026-07-07", 1)]);
        const peers = [{ startDate: "2026-07-05", endDate: "2026-07-09", quantity: 5, source: "Material Block #1" }];
        const r = await checkLabourAvailability(1, "2026-07-06", "2026-07-12", 2, 55, peers);
        expect(r.committedQuantity).toBe(9); // 4 (db) + 5 (peer) on 07-06/07
        expect(r.available).toBe(false);
    });
    it("peers on different days do not collide", async () => {
        mockDb(10, []);
        const peers = [{ startDate: "2026-07-01", endDate: "2026-07-03", quantity: 8 }];
        const r = await checkMaterialAvailability(1, "2026-07-04", "2026-07-08", 8, null, peers);
        expect(r.available).toBe(true);
    });
});

describe("validateAssignmentBlocks - two blocks in one payload exceeding stock on the same day", () => {
    beforeEach(() => dbTenantMock.mockReset());
    it("rejects with a 409 naming the other block", async () => {
        dbTenantMock.mockImplementation(async (sql) => {
            if (/company_settings/.test(sql)) return [[{ weekendDays: [] }]];
            if (/SELECT totalQuantity/.test(sql)) return [[{ totalQuantity: 10 }]];
            return [[]];
        });
        const blocks = [
            { blockType: "MATERIAL", materialId: 7, quantity: 6, startDate: "2026-07-01", endDate: "2026-07-05" },
            { blockType: "MATERIAL", materialId: 7, quantity: 6, startDate: "2026-07-05", endDate: "2026-07-09" },
        ];
        await expect(validateAssignmentBlocks(blocks)).rejects.toMatchObject({ status: 409 });
    });
    it("accepts the same quantities on non-overlapping days", async () => {
        dbTenantMock.mockImplementation(async (sql) => {
            if (/company_settings/.test(sql)) return [[{ weekendDays: [] }]];
            if (/SELECT totalQuantity/.test(sql)) return [[{ totalQuantity: 10 }]];
            return [[]];
        });
        const blocks = [
            { blockType: "MATERIAL", materialId: 7, quantity: 6, startDate: "2026-07-01", endDate: "2026-07-04" },
            { blockType: "MATERIAL", materialId: 7, quantity: 6, startDate: "2026-07-05", endDate: "2026-07-09" },
        ];
        await expect(validateAssignmentBlocks(blocks)).resolves.toBeUndefined();
    });
});

describe("withAvailabilityExecutor / validateAssignmentBlocks(tx) - no second pooled connection", () => {
    beforeEach(() => dbTenantMock.mockReset());
    it("runs every availability read on the supplied transaction connection", async () => {
        const tx = {
            execute: vi.fn(async (sql) => {
                if (/company_settings/.test(sql)) return [[{ weekendDays: [] }]];
                if (/SELECT status FROM `vehicles`/.test(sql)) return [[{ status: "ACTIVE" }]];
                return [[]];
            }),
        };
        const blocks = [{ blockType: "VEHICLE", vehicleId: 3, startDate: "2026-07-01", endDate: "2026-07-03" }];
        await validateAssignmentBlocks(blocks, null, tx);
        expect(tx.execute).toHaveBeenCalled();
        expect(dbTenantMock).not.toHaveBeenCalled();
    });
    it("falls back to the pool when no tx is given", async () => {
        dbTenantMock.mockImplementation(async (sql) => {
            if (/SELECT status FROM `vehicles`/.test(sql)) return [[{ status: "ACTIVE" }]];
            if (/company_settings/.test(sql)) return [[{ weekendDays: [] }]];
            return [[]];
        });
        await validateAssignmentBlocks([{ blockType: "VEHICLE", vehicleId: 3, startDate: "2026-07-01", endDate: "2026-07-03" }]);
        expect(dbTenantMock).toHaveBeenCalled();
    });
    it("withAvailabilityExecutor(null, fn) just runs fn", async () => {
        expect(await withAvailabilityExecutor(null, async () => 5)).toBe(5);
    });
});
