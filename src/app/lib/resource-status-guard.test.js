import { describe, it, expect, vi } from "vitest";

vi.mock("@/app/lib/db", () => ({ dbTenant: vi.fn() }));

import { isTakingOutOfService, hasActiveVehicleBlock, hasActiveOperatorBlock } from "./resource-status-guard";

describe("isTakingOutOfService", () => {
    it("is true only when the status really changes to something other than ACTIVE", () => {
        expect(isTakingOutOfService("ACTIVE", "INACTIVE")).toBe(true);
        expect(isTakingOutOfService("ACTIVE", "UNDER_MAINTENANCE")).toBe(true);
        expect(isTakingOutOfService("ACTIVE", "ON_LEAVE")).toBe(true);
        expect(isTakingOutOfService("ACTIVE", "BLOCKED")).toBe(true);
    });
    it("never blocks reactivation or an unchanged status (re-saving an inactive record)", () => {
        expect(isTakingOutOfService("INACTIVE", "ACTIVE")).toBe(false);
        expect(isTakingOutOfService("ON_LEAVE", "ACTIVE")).toBe(false);
        expect(isTakingOutOfService("INACTIVE", "INACTIVE")).toBe(false);
    });
});

describe("active block lookups", () => {
    it("vehicle: queries live ACTIVE blocks that have not ended", async () => {
        const exec = vi.fn().mockResolvedValue([[{ id: 5 }]]);
        expect(await hasActiveVehicleBlock(7, exec)).toBe(true);
        const [sql, params] = exec.mock.calls[0];
        expect(sql).toMatch(/vehicleId = \?/);
        expect(sql).toMatch(/status = 'ACTIVE'/);
        expect(sql).toMatch(/endDate >= NOW\(\)/);
        expect(params).toEqual([7]);
        exec.mockResolvedValue([[]]);
        expect(await hasActiveVehicleBlock(7, exec)).toBe(false);
    });
    it("operator: only counts blocks where the operator is live (not a stale operatorId on a no-operator vehicle block)", async () => {
        const exec = vi.fn().mockResolvedValue([[{ id: 9 }]]);
        expect(await hasActiveOperatorBlock(3, exec)).toBe(true);
        const [sql, params] = exec.mock.calls[0];
        expect(sql).toMatch(/operatorId = \?/);
        expect(sql).toMatch(/blockType != 'VEHICLE' OR withOperator = 1/);
        expect(sql).toMatch(/status = 'ACTIVE'/);
        expect(params).toEqual([3]);
        exec.mockResolvedValue([[]]);
        expect(await hasActiveOperatorBlock(3, exec)).toBe(false);
    });
});
