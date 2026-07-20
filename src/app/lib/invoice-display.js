/**
 * Presentation-only transform of invoice_items, shared by the PDF generator and
 * the on-screen invoice view so both stay in sync. Two independent toggles:
 *
 * groupDetour=true collapses non-bundled detour children (sharing detourBlockId)
 * into one summary row per detour (detour name only), using the summed total.
 * Already-bundled detour rows (blockType === "BUNDLE") are always a single row
 * regardless of this toggle — there's nothing left to group.
 *
 * showOperator=false merges a VEHICLE row with its paired OPERATOR row (matched
 * by shared vehicleId) into one row showing the vehicle code with the combined
 * total. Only applies to actual vehicle+operator pairs; standalone vehicles/
 * operators are untouched. Runs on whatever's left after detour grouping, so a
 * vehicle+operator pair inside a grouped detour is already collapsed and not
 * touched again here.
 */
export function buildInvoiceDisplayItems(items, { showOperator, groupDetour }) {
    let working = (items || []).slice();

    if (groupDetour) {
        const detourBuckets = new Map();
        const rest = [];
        for (const item of working) {
            if (item.detourBlockId && item.blockType !== "BUNDLE") {
                if (!detourBuckets.has(item.detourBlockId)) {
                    detourBuckets.set(item.detourBlockId, {
                        detourTemplateName: item.detourTemplateName,
                        total: 0,
                        days: 0,
                    });
                }
                const bucket = detourBuckets.get(item.detourBlockId);
                bucket.total += Number(item.total || 0);
                bucket.days = Math.max(bucket.days, Number(item.days || 0));
            } else {
                rest.push(item);
            }
        }
        const grouped = Array.from(detourBuckets.values()).map((b) => ({
            description: b.detourTemplateName || "Detour Service",
            total: b.total,
            days: b.days,
            blockType: "BUNDLE",
            vehicleId: null,
        }));
        working = [...rest, ...grouped];
    }

    if (!showOperator) {
        const consumed = new Set();
        const merged = [];
        for (let i = 0; i < working.length; i++) {
            if (consumed.has(i)) continue;
            const item = working[i];
            if (item.blockType === "VEHICLE" && item.vehicleId) {
                const opIdx = working.findIndex((other, j) =>
                    j !== i && !consumed.has(j) &&
                    other.blockType === "OPERATOR" && other.vehicleId === item.vehicleId
                );
                if (opIdx !== -1) {
                    consumed.add(opIdx);
                    merged.push({
                        ...item,
                        description: item.vehicleCode || item.description,
                        total: Number(item.total || 0) + Number(working[opIdx].total || 0),
                    });
                    continue;
                }
            }
            merged.push(item);
        }
        working = merged;
    }

    return working;
}

/**
 * True when every item is an already-bundled detour line (blockType === "BUNDLE").
 * In that case "Show Operator" has nothing to affect — there's no vehicle/operator
 * split or unbundled detour breakdown to toggle — so the control should be hidden.
 */
export function hasOnlyBundledDetourItems(items) {
    const list = items || [];
    return list.length > 0 && list.every((i) => i.blockType === "BUNDLE");
}

/**
 * True when at least one item is a non-bundled detour child (detourBlockId set,
 * blockType !== "BUNDLE"). Gates the "Group Detour Service in PDF" checkbox —
 * it has nothing to do when there's no unbundled detour service on the invoice.
 */
export function hasUnbundledDetourItems(items) {
    const list = items || [];
    return list.some((i) => i.detourBlockId && i.blockType !== "BUNDLE");
}
