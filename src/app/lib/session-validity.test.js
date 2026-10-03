import { describe, it, expect, vi, beforeEach } from "vitest";
import { resolveSessionUser, invalidateSessionCache } from "./session-validity";

beforeEach(() => invalidateSessionCache());

describe("resolveSessionUser", () => {
    it("active user -> not revoked, reports the current roleId", async () => {
        const lookup = vi.fn().mockResolvedValue({ status: "ACTIVE", roleId: 4 });
        expect(await resolveSessionUser(10, lookup)).toEqual({ revoked: false, roleId: 4 });
    });
    it("INACTIVE / SUSPENDED / deleted users are revoked", async () => {
        expect(await resolveSessionUser(11, vi.fn().mockResolvedValue({ status: "INACTIVE", roleId: 4 }))).toEqual({ revoked: true });
        expect(await resolveSessionUser(12, vi.fn().mockResolvedValue({ status: "SUSPENDED", roleId: 4 }))).toEqual({ revoked: true });
        expect(await resolveSessionUser(13, vi.fn().mockResolvedValue(null))).toEqual({ revoked: true });
    });
    it("fails OPEN when the lookup errors (a DB blip must not log everyone out)", async () => {
        const lookup = vi.fn().mockRejectedValue(new Error("pool exhausted"));
        expect(await resolveSessionUser(14, lookup)).toBeNull();
    });
    it("caches per user so repeated calls cost one query; invalidate forces a re-read", async () => {
        const lookup = vi.fn().mockResolvedValue({ status: "ACTIVE", roleId: 1 });
        await resolveSessionUser(15, lookup);
        await resolveSessionUser(15, lookup);
        await resolveSessionUser(15, lookup);
        expect(lookup).toHaveBeenCalledTimes(1);
        invalidateSessionCache(15);
        await resolveSessionUser(15, lookup);
        expect(lookup).toHaveBeenCalledTimes(2);
    });
    it("a deactivation is picked up once the TTL passes", async () => {
        const lookup = vi.fn().mockResolvedValueOnce({ status: "ACTIVE", roleId: 1 }).mockResolvedValueOnce({ status: "INACTIVE", roleId: 1 });
        const t0 = Date.now();
        expect((await resolveSessionUser(16, lookup, t0)).revoked).toBe(false);
        expect((await resolveSessionUser(16, lookup, t0 + 10_000)).revoked).toBe(false);
        expect((await resolveSessionUser(16, lookup, t0 + 31_000)).revoked).toBe(true);
    });
    it("ignores tokens without a usable userId", async () => {
        const lookup = vi.fn();
        expect(await resolveSessionUser(undefined, lookup)).toBeNull();
        expect(await resolveSessionUser("abc", lookup)).toBeNull();
        expect(lookup).not.toHaveBeenCalled();
    });
});
