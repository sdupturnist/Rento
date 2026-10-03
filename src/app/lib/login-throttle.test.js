import { describe, it, expect, beforeEach } from "vitest";
import { getTrustedClientIp, normalizeLoginEmail, phantomLoginState, recordPhantomFailure, __resetPhantomForTests } from "./login-throttle";
import { checkRateLimit } from "./rate-limit";

const hdr = (v) => ({ get: (k) => (k.toLowerCase() === "x-forwarded-for" ? v : null) });

describe("getTrustedClientIp", () => {
    it("trusts no header by default (0 hops) -> null, so callers skip per-IP limiting", () => {
        expect(getTrustedClientIp(hdr("1.2.3.4"), 0)).toBeNull();
        expect(getTrustedClientIp(hdr("1.2.3.4"), undefined)).toBeNull();
    });
    it("one trusted proxy: the LAST hop is the client, a spoofed prefix is ignored", () => {
        expect(getTrustedClientIp(hdr("6.6.6.6, 9.9.9.9"), 1)).toBe("9.9.9.9");
        expect(getTrustedClientIp(hdr("9.9.9.9"), 1)).toBe("9.9.9.9");
    });
    it("two trusted proxies: second from the right; too-short chain -> null", () => {
        expect(getTrustedClientIp(hdr("6.6.6.6, 9.9.9.9, 10.0.0.1"), 2)).toBe("9.9.9.9");
        expect(getTrustedClientIp(hdr("10.0.0.1"), 2)).toBeNull();
    });
    it("missing header -> null", () => {
        expect(getTrustedClientIp(hdr(null), 1)).toBeNull();
    });
});

describe("normalizeLoginEmail", () => {
    it("is case/space-insensitive so case variants share one limiter bucket", () => {
        expect(normalizeLoginEmail("  Admin@Example.COM ")).toBe("admin@example.com");
    });
});

describe("phantom lockout for unknown emails", () => {
    beforeEach(() => __resetPhantomForTests());
    it("locks after maxAttempts failures exactly like a real account, then reports locked", () => {
        const opts = { maxAttempts: 3, lockoutDurationMinutes: 15 };
        expect(recordPhantomFailure("ghost@x.com", opts).justLocked).toBe(false);
        expect(recordPhantomFailure("ghost@x.com", opts).justLocked).toBe(false);
        expect(recordPhantomFailure("ghost@x.com", opts).justLocked).toBe(true);
        const s = phantomLoginState("ghost@x.com", opts);
        expect(s.locked).toBe(true);
        expect(s.until).toBeInstanceOf(Date);
    });
    it("lock expires after the configured duration", () => {
        const opts = { maxAttempts: 1, lockoutDurationMinutes: 1 };
        const t0 = 1_000_000;
        recordPhantomFailure("g@x.com", opts, t0);
        expect(phantomLoginState("g@x.com", opts, t0 + 30_000).locked).toBe(true);
        expect(phantomLoginState("g@x.com", opts, t0 + 61_000).locked).toBe(false);
    });
});

describe("checkRateLimit options", () => {
    it("keeps the default 10/min budget and honours a custom max", async () => {
        let last;
        for (let i = 0; i < 10; i++) last = await checkRateLimit("t:default");
        expect(last.limited).toBe(false);
        expect((await checkRateLimit("t:default")).limited).toBe(true);
        for (let i = 0; i < 30; i++) last = await checkRateLimit("t:ip", { max: 30 });
        expect(last.limited).toBe(false);
        expect((await checkRateLimit("t:ip", { max: 30 })).limited).toBe(true);
    });
});
