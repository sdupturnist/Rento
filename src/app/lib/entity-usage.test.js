import { describe, it, expect, vi, beforeEach } from "vitest";

const tx = { execute: vi.fn() };
vi.mock("@/app/lib/db", () => ({
    dbTenant: vi.fn(),
    withTenantTransaction: vi.fn(async (cb) => cb(tx)),
}));

import { checkEntityUsage, deleteIfUnused, usageConflictResponse } from "./entity-usage";
import { AppError } from "./errors";

beforeEach(() => tx.execute.mockReset());

describe("checkEntityUsage executor", () => {
    it("runs the counts on the supplied executor (the open transaction), not the pool", async () => {
        const exec = vi.fn().mockResolvedValue([[{ cnt: 0 }]]);
        const r = await checkEntityUsage("material", 4, exec);
        expect(r.inUse).toBe(false);
        expect(exec).toHaveBeenCalled();
        expect(exec.mock.calls[0][1]).toEqual([4]);
    });
    it("customers and projects now count quotes (previously an opaque FK 500)", async () => {
        for (const type of ["customer", "project"]) {
            const exec = vi.fn(async (sql) => [[{ cnt: /`quotes`/.test(sql) ? 2 : 0 }]]);
            const r = await checkEntityUsage(type, 1, exec);
            expect(r.usedIn).toEqual(["Quotes"]);
            expect(r.counts.Quotes).toBe(2);
        }
    });
});

describe("deleteIfUnused", () => {
    it("locks the parent row first, re-checks usage in the tx, then deletes", async () => {
        tx.execute.mockResolvedValue([[{ cnt: 0 }]]);
        const steps = vi.fn();
        await deleteIfUnused({ entityType: "material", table: "materials", id: 4 }, steps);
        expect(tx.execute.mock.calls[0][0]).toMatch(/SELECT id FROM `materials` WHERE id = \? FOR UPDATE/);
        expect(tx.execute.mock.calls.length).toBeGreaterThan(1); // usage counts ran on the tx
        expect(steps).toHaveBeenCalledWith(tx);
    });
    it("throws a 409 AppError and performs NO delete when the record became used", async () => {
        tx.execute.mockImplementation(async (sql) => [[{ cnt: /FOR UPDATE/.test(sql) ? 1 : (/assignment_blocks/.test(sql) ? 3 : 0) }]]);
        const steps = vi.fn();
        await expect(deleteIfUnused({ entityType: "material", table: "materials", id: 4 }, steps)).rejects.toMatchObject({
            status: 409,
            message: "Cannot delete: this record is referenced in Assignments (3).",
        });
        expect(steps).not.toHaveBeenCalled();
    });
});

describe("usageConflictResponse", () => {
    it("maps AppError 409 and MySQL FK-restrict errors to a 409 with a clear message", async () => {
        const a = usageConflictResponse(new AppError("Cannot delete: this record is referenced in Quotes (1).", 409));
        expect(a.status).toBe(409);
        expect((await a.json()).message).toMatch(/Quotes/);
        const b = usageConflictResponse(Object.assign(new Error("Cannot delete or update a parent row ..."), { errno: 1451, code: "ER_ROW_IS_REFERENCED_2" }));
        expect(b.status).toBe(409);
        expect((await b.json()).message).toBe("Cannot delete: this record is still referenced by other records.");
    });
    it("returns null for anything else so the handler keeps its 500", () => {
        expect(usageConflictResponse(new Error("boom"))).toBeNull();
        expect(usageConflictResponse(new AppError("bad", 400))).toBeNull();
    });
});
