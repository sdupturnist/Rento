/**
 * Snapshot of a detour bundle's per-day price for a DETOUR block.
 *
 * Billing (invoice-helpers.js / api/invoices/preview) uses `block.bundlePrice` and only falls
 * back to the LIVE template `bundleCostPerDay` when it is NULL — so a block saved without an
 * explicit price would silently re-price whenever the template is edited later. Callers use
 * this at block create/save time to freeze the template's current price onto the block.
 *
 * An explicit price (including 0) always wins; non-bundle blocks and blocks without a template
 * keep whatever they carried.
 *
 * @param {{execute: Function}} tx  transaction connection (or anything with mysql2's execute)
 * @param {{blockType?: string, bundleBilling?: boolean, bundlePrice?: number|null, detourTemplateId?: number|null}} block
 * @returns {Promise<number|null>}
 */
export async function resolveBundlePrice(tx, block) {
    const explicit = block?.bundlePrice;
    if (explicit != null && explicit !== "" && Number.isFinite(Number(explicit))) return Number(explicit);
    if (block?.blockType !== "DETOUR" || !block.bundleBilling || !block.detourTemplateId) return null;
    const [rows] = await tx.execute(
        "SELECT bundleCostPerDay FROM `detour_service_templates` WHERE id = ? LIMIT 1",
        [block.detourTemplateId]
    );
    const price = rows?.[0]?.bundleCostPerDay;
    return price != null ? Number(price) : null;
}
