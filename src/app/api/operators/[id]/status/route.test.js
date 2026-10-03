import { describe, it, expect, vi, beforeEach } from "vitest";

const dbTenant = vi.fn();
vi.mock("@/app/lib/db", () => ({ dbTenant: (...a) => dbTenant(...a) }));
vi.mock("@/app/lib/auth", () => ({ getSession: vi.fn().mockResolvedValue({ userId: 1 }) }));
vi.mock("@/app/lib/permissions", () => ({ verifySessionPermission: vi.fn().mockResolvedValue(true) }));
vi.mock("@/app/lib/logger", () => ({ logActivity: vi.fn() }));
const hasActiveOperatorBlock = vi.fn();
vi.mock("@/app/lib/resource-status-guard", async (orig) => ({ ...(await orig()), hasActiveOperatorBlock: (...a) => hasActiveOperatorBlock(...a) }));

import { PATCH } from "./route";

const call = (status) => PATCH({ json: async () => ({ status }) }, { params: Promise.resolve({ id: "5" }) });

beforeEach(() => {
    dbTenant.mockReset();
    hasActiveOperatorBlock.mockReset();
    dbTenant.mockImplementation(async (sql) => {
        if (/^SELECT status, name/.test(sql)) return [[{ status: "ACTIVE", name: "Ali" }]];
        if (/^SELECT \*/.test(sql)) return [[{ id: 5, status: "X" }]];
        return [{ affectedRows: 1 }];
    });
});

describe("PATCH /api/operators/[id]/status", () => {
    it("returns a clear 409 and does not update while a live booking uses the operator", async () => {
        hasActiveOperatorBlock.mockResolvedValue(true);
        const res = await call("ON_LEAVE");
        expect(res.status).toBe(409);
        expect((await res.json()).message).toMatch(/active assignment/i);
        expect(dbTenant.mock.calls.some(([sql]) => /^UPDATE/.test(sql))).toBe(false);
    });
    it("allows going off duty when the operator has no live booking", async () => {
        hasActiveOperatorBlock.mockResolvedValue(false);
        const res = await call("INACTIVE");
        expect(res.status).toBe(200);
        expect(dbTenant.mock.calls.some(([sql]) => /^UPDATE/.test(sql))).toBe(true);
    });
    it("always allows reactivation without even checking bookings", async () => {
        dbTenant.mockImplementation(async (sql) => {
            if (/^SELECT status, name/.test(sql)) return [[{ status: "ON_LEAVE", name: "Ali" }]];
            if (/^SELECT \*/.test(sql)) return [[{ id: 5 }]];
            return [{}];
        });
        hasActiveOperatorBlock.mockResolvedValue(true);
        const res = await call("ACTIVE");
        expect(res.status).toBe(200);
        expect(hasActiveOperatorBlock).not.toHaveBeenCalled();
    });
});
