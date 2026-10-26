/**
 * Package-price caption for a Bundle Package ("detour") group row on a timesheet:
 * "N day(s) x PRICE = TOTAL", read from the bundle pricing frozen on the lines at generation
 * (bundleBillingSnapshot / bundlePriceSnapshot). Returns null when the package is not billed as
 * a bundle or has no price, so the row keeps showing days only. Display only - the lines and
 * their daily time logs are never changed.
 */
export function bundlePackageLabel(group) {
    const price = Number(group?.bundlePriceSnapshot);
    if (!group?.bundleBillingSnapshot || !Number.isFinite(price) || price <= 0) return null;
    const days = new Set(group._dates || []).size || 1;
    return `Package price: ${days} day${days === 1 ? "" : "s"} x ${price.toFixed(2)} = ${(days * price).toFixed(2)}`;
}
