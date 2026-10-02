import { describe, it, expect } from "vitest";
import { getPublicBaseUrl, toAbsoluteEmailAssetUrl } from "./public-url";

const req = (headers = {}, origin = "http://localhost:3011") => ({
    headers: { get: (n) => headers[n.toLowerCase()] ?? null },
    nextUrl: { origin },
});

describe("getPublicBaseUrl", () => {
    it("prefers APP_BASE_URL, then NEXT_PUBLIC_APP_URL", () => {
        expect(getPublicBaseUrl(req({ "x-forwarded-host": "x.com" }), { APP_BASE_URL: "https://erp.example.com/" })).toBe("https://erp.example.com");
        expect(getPublicBaseUrl(req(), { NEXT_PUBLIC_APP_URL: "https://pub.example.com" })).toBe("https://pub.example.com");
    });
    it("ignores a localhost env value", () => {
        expect(getPublicBaseUrl(req({ "x-forwarded-host": "erp.example.com", "x-forwarded-proto": "https" }), { APP_BASE_URL: "http://localhost:3011" })).toBe("https://erp.example.com");
    });
    it("uses x-forwarded-host/proto behind IIS (origin is localhost:3011)", () => {
        expect(getPublicBaseUrl(req({ "x-forwarded-host": "erp.example.com, other", "x-forwarded-proto": "https" }), {})).toBe("https://erp.example.com");
        expect(getPublicBaseUrl(req({ "x-forwarded-host": "erp.example.com" }), {})).toBe("https://erp.example.com");
        expect(getPublicBaseUrl(req({ "x-forwarded-host": "intranet:8080", "x-forwarded-proto": "http" }), {})).toBe("http://intranet:8080");
    });
    it("falls back to Host header, then a non-local origin, never localhost", () => {
        expect(getPublicBaseUrl(req({ host: "erp.example.com" }), {})).toBe("https://erp.example.com");
        expect(getPublicBaseUrl(req({}, "https://real.example.com"), {})).toBe("https://real.example.com");
        expect(getPublicBaseUrl(req({ host: "localhost:3011" }), {})).toBeNull();
        expect(getPublicBaseUrl(req({ host: "127.0.0.1:3011" }), {})).toBeNull();
    });
    it("rejects header values that could break out of an attribute", () => {
        expect(getPublicBaseUrl(req({ "x-forwarded-host": 'evil.com"><script>' }), {})).toBeNull();
    });
});

describe("toAbsoluteEmailAssetUrl", () => {
    it("joins relative paths, passes absolute through, null when unknown", () => {
        expect(toAbsoluteEmailAssetUrl("/uploads/a.png", req(), { APP_BASE_URL: "https://e.com" })).toBe("https://e.com/uploads/a.png");
        expect(toAbsoluteEmailAssetUrl("uploads/a.png", req(), { APP_BASE_URL: "https://e.com" })).toBe("https://e.com/uploads/a.png");
        expect(toAbsoluteEmailAssetUrl("https://cdn/x.png", req(), {})).toBe("https://cdn/x.png");
        expect(toAbsoluteEmailAssetUrl("/uploads/a.png", req(), {})).toBeNull();
        expect(toAbsoluteEmailAssetUrl("", req(), {})).toBeNull();
    });
});
