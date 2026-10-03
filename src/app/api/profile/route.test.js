import { describe, it, expect, vi } from "vitest";

const getSession = vi.fn();
vi.mock("@/app/lib/db", () => ({ dbTenant: vi.fn().mockResolvedValue([[{ id: 7, name: "N", email: "e", phone: null, avatarUrl: null, role_name: "R" }]]) }));
vi.mock("@/app/lib/auth", () => ({ getSession: (...a) => getSession(...a) }));
vi.mock("@/app/lib/logger", () => ({ logActivity: vi.fn() }));
vi.mock("@/app/lib/storage", () => ({ deleteFilesByUrl: vi.fn() }));

import { GET, PUT } from "./route";

describe("/api/profile and API keys", () => {
    it("an API-key session (carrying its creator's userId) cannot read or edit the profile", async () => {
        getSession.mockResolvedValue({ userId: 7, isApi: true, role: "API" });
        expect((await GET()).status).toBe(401);
        expect((await PUT({ json: async () => ({ name: "x" }) })).status).toBe(401);
    });
    it("a normal logged-in user still reads their profile", async () => {
        getSession.mockResolvedValue({ userId: 7, role: "Admin" });
        const res = await GET();
        expect(res.status).toBe(200);
    });
    it("a profile avatar must be an uploaded file URL", async () => {
        getSession.mockResolvedValue({ userId: 7, role: "Admin" });
        const res = await PUT({ json: async () => ({ name: "x", avatarUrl: "javascript:alert(1)" }) });
        expect(res.status).toBe(400);
    });
});
