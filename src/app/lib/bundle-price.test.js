import { describe, it, expect, vi } from "vitest";
import { resolveBundlePrice } from "./bundle-price";

const txReturning = (price) => ({ execute: vi.fn().mockResolvedValue([[{ bundleCostPerDay: price }]]) });
const detour = (over = {}) => ({ blockType: "DETOUR", bundleBilling: true, bundlePrice: null, detourTemplateId: 5, ...over });

describe("resolveBundlePrice", () => {
    it("snapshots the template price when the block carries none", async () => {
        const tx = txReturning("1500.00");
        expect(await resolveBundlePrice(tx, detour())).toBe(1500);
        expect(tx.execute).toHaveBeenCalledTimes(1);
    });
    it("keeps an explicit price (even 0) without touching the DB", async () => {
        const tx = txReturning(1500);
        expect(await resolveBundlePrice(tx, detour({ bundlePrice: 900 }))).toBe(900);
        expect(await resolveBundlePrice(tx, detour({ bundlePrice: 0 }))).toBe(0);
        expect(tx.execute).not.toHaveBeenCalled();
    });
    it("returns null for non-bundle / non-detour / template-less blocks", async () => {
        const tx = txReturning(1500);
        expect(await resolveBundlePrice(tx, detour({ bundleBilling: false }))).toBeNull();
        expect(await resolveBundlePrice(tx, detour({ blockType: "VEHICLE" }))).toBeNull();
        expect(await resolveBundlePrice(tx, detour({ detourTemplateId: null }))).toBeNull();
        expect(tx.execute).not.toHaveBeenCalled();
    });
});
