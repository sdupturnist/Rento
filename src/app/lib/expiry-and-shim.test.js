import { describe, it, expect, vi, beforeEach } from "vitest";

const executeMock = vi.fn();
vi.mock("mysql2/promise", () => ({
    default: { createPool: () => ({ execute: executeMock, query: executeMock, on: () => {} }) },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

import { dbQuery } from "@/app/lib/db";
import { getExpiryItemsForTenant, daysUntilExpiry } from "@/app/lib/services/expiry-service";

beforeEach(() => {
    executeMock.mockReset();
});

describe("Db shim fails loudly on unsupported Prisma features", () => {
    it("rejects include", async () => {
        await expect(dbQuery.vehicle.findMany({ where: { status: "ACTIVE" }, include: { documents: true } })).rejects.toThrow(/include/);
        expect(executeMock).not.toHaveBeenCalled();
    });
    it("rejects OR / AND / NOT in where", async () => {
        for (const key of ["OR", "AND", "NOT"]) {
            await expect(dbQuery.vehicle.findMany({ where: { [key]: [{ status: "ACTIVE" }] } })).rejects.toThrow(key);
        }
        expect(executeMock).not.toHaveBeenCalled();
    });
    it("rejects unknown where operators and nested select", async () => {
        await expect(dbQuery.vehicle.findMany({ where: { documents: { some: { id: 1 } } } })).rejects.toThrow(/some/);
        await expect(dbQuery.vehicle.findMany({ select: { documents: { select: { id: true } } } })).rejects.toThrow(/nested select/);
    });
    it("rejects the non-atomic $transaction([...]) array form", async () => {
        await expect(dbQuery.$transaction([Promise.resolve(1)])).rejects.toThrow(/array form/);
    });
    it("still serves plain flat queries", async () => {
        executeMock.mockResolvedValueOnce([[{ id: 1 }]]);
        const rows = await dbQuery.vehicle.findMany({ where: { status: "ACTIVE", id: { in: [1, 2] } }, select: { id: true } });
        expect(rows).toEqual([{ id: 1 }]);
        expect(executeMock.mock.calls[0][0]).toContain("`status` = ?");
    });
});

describe("getExpiryItemsForTenant (raw SQL)", () => {
    it("returns vehicle and operator documents, not only registration/licence", async () => {
        const soon = new Date(Date.now() + 5 * 86400000);
        executeMock.mockImplementation(async (sql) => {
            if (sql.includes("FROM `vehicles` v") && !sql.includes("vehicle_documents")) return [[{ id: 1, regNo: "A-1", registrationExpiry: soon, brandName: "Cat" }]];
            if (sql.includes("vehicle_documents")) return [[{ id: 10, name: "Insurance", expiryDate: soon, vehicleId: 1, regNo: "A-1" }]];
            if (sql.includes("FROM `operators` WHERE")) return [[{ id: 2, name: "Ali", licenseNumber: "L1", licenseExpiry: soon }]];
            if (sql.includes("operator_documents")) return [[{ id: 20, name: "Visa", expiryDate: soon, operatorId: 2, operatorName: "Ali" }]];
            if (sql.includes("labour_documents")) return [[]];
            return [[]];
        });
        const items = await getExpiryItemsForTenant(null, { vehicleExpiryThresholds: [7, 14, 30], operatorExpiryThresholds: "[7,14,30]" });
        expect(items.map((i) => i.type).sort()).toEqual(["Operator Document", "Operator License", "Vehicle Document", "Vehicle Registration"]);
        expect(items.find((i) => i.type === "Vehicle Document")).toMatchObject({ id: "v-doc-10", entityId: 1, link: "/vehicles/1", category: "document" });
        expect(items.find((i) => i.type === "Operator Document")).toMatchObject({ id: "o-doc-20", link: "/operators/2" });
    });
    it("daysUntilExpiry matches the cron email formula", () => {
        const today = new Date(2026, 9, 2);
        expect(daysUntilExpiry(new Date(2026, 9, 12), today)).toBe(10);
        expect(daysUntilExpiry(new Date(2026, 9, 1), today)).toBe(-1);
    });
});
