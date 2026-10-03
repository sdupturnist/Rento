import { describe, it, expect, vi, beforeEach } from "vitest";

const dbTenant = vi.fn();
vi.mock("@/app/lib/db", () => ({ dbTenant: (...a) => dbTenant(...a) }));
vi.mock("@/app/lib/auth", () => ({ setSession: vi.fn() }));
vi.mock("@/app/lib/file-logging", () => ({ appendLogLine: vi.fn() }));
vi.mock("@/app/lib/log-paths", () => ({ tenantAuditFile: () => "x" }));
vi.mock("@/app/lib/security-settings", () => ({
    getTenantSecuritySettings: async () => ({ maxFailedLoginAttempts: 3, lockoutDurationMinutes: 15 }),
    clearUserLock: vi.fn(),
    getLockoutExpiry: () => null,
    isUserCurrentlyLocked: () => false,
}));

import { POST } from "./route";
import { __resetPhantomForTests } from "@/app/lib/login-throttle";

const req = (email, password = "wrong-password") => ({
    json: async () => ({ email, password }),
    headers: { get: () => null },
});

beforeEach(() => {
    __resetPhantomForTests();
    dbTenant.mockReset();
    dbTenant.mockResolvedValue([[]]); // no user rows (unknown email); logAuth lookups also see none
});

describe("POST /api/auth/login for an unknown email", () => {
    it("behaves like a real account: 401 until the lock threshold, then the same 423 lockout replies", async () => {
        const email = "ghost-a@example.com";
        expect((await POST(req(email))).status).toBe(401);
        expect((await POST(req(email))).status).toBe(401);
        const third = await POST(req(email));
        expect(third.status).toBe(423);
        expect((await third.json()).message).toMatch(/locked/i);
        expect((await POST(req(email))).status).toBe(423);
    });
    it("case variants of the same email share the counter", async () => {
        await POST(req("Ghost-B@Example.com"));
        await POST(req("ghost-b@example.com"));
        expect((await POST(req("GHOST-B@EXAMPLE.COM"))).status).toBe(423);
    });
});
