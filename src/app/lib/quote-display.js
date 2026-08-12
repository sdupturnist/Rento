import { round2 } from "@/app/lib/quote-helpers";

/**
 * Presentation-only transform of quote_items rows, shared by the PDF generator and
 * the on-screen QuoteTemplate so both stay in sync — the same pattern as
 * invoice-display.js. Three independent toggles, applied in order:
 *
 * groupDetour=true collapses unbundled detour children (parentItemId set, sharing
 * the same parent) into one summary row per detour, using the SUM of their
 * lineNet/vatAmount/lineTotal. An already-bundled DETOUR row (parentItemId === null)
 * is always a single row regardless of this toggle — there's nothing left to group.
 *
 * showOperator=false collapses a line's separately-billed operator amount into its
 * base rate for display: instead of showing "Vehicle 10 day x 500 = 5,000" and
 * "Operator 10 day x 150 = 1,500" as two sub-lines under one row (the vehicle and
 * its attached operator live on the SAME quote_items row by design — see
 * QUOTE_MODULE_CHANGES.md — there is no separate operator row to merge), it shows
 * one combined rate "10 day x 650 = 6,500". The stored lineTotal never changes —
 * only how the same number is broken down on the page.
 *
 * showInDays=true displays an HOUR-unit line as days (quantity / fullDayHours) at a
 * scaled rate (unitPrice * fullDayHours). This preserves the underlying lineTotal
 * exactly, but NOT the printed qty x rate arithmetic to 2dp — 5 hours at
 * fullDayHours=8 prints as 0.63 days, and 0.63 x (rate x 8) will not visibly equal
 * the line total to the last cent. The stored lineTotal is always what's printed as
 * the line's total and what the subtotal reconciles against; only the qty/rate
 * columns are re-expressed. If that rounding drift is unacceptable on a given
 * document, suppress the Rate column for converted lines instead of trusting the
 * displayed multiplication.
 *
 * showNarration=false strips each line's narration from the output entirely
 * (set to null). Callers must render narration purely from the transformed
 * item's own `narration` field — never fall back to the source item — or the
 * toggle silently does nothing for that renderer, which is exactly the bug
 * this comment exists to prevent (the on-screen QuoteTemplate originally read
 * item.narration itself instead of the transformed output and ignored the
 * toggle entirely; quote-pdf.js separately re-checked the flag inline instead
 * of trusting this transform, which happened to work but left two sources of
 * truth for the same toggle).
 *
 * None of these toggles ever change lineNet/vatAmount/lineTotal (except summing
 * them, unchanged, into fewer rows for groupDetour) — so subtotal/vatTotal/
 * grandTotal, and the invariant that displayed lines sum to the printed totals,
 * hold under every combination.
 */
export function buildQuoteDisplayItems(items, { showOperator = true, groupDetour = false, showInDays = false, showNarration = true, fullDayHours = 8 } = {}) {
    // An unbundled detour needs a real quote_items row for its children's
    // parentItemId to point at (quote_items has no separate "detour" table to
    // reference, unlike invoice_items.detourBlockId -> assignment_blocks) — but
    // that header row is a pure DB anchor, never priced (quantity/lineTotal 0),
    // and must never render as its own zero-value line under EITHER toggle
    // state: with groupDetour=false it would sit beside its own children
    // showing "$0", and with groupDetour=true it would sit beside the summed
    // group row showing the same detour name twice. Drop it unconditionally.
    let working = (items || []).filter((item) =>
        !(item.resourceType === "DETOUR" && !item.parentItemId && Number(item.quantity || 0) === 0 && Number(item.lineTotal || 0) === 0)
    );

    if (groupDetour) {
        const buckets = new Map();
        const rest = [];
        for (const item of working) {
            if (item.parentItemId) {
                if (!buckets.has(item.parentItemId)) {
                    buckets.set(item.parentItemId, {
                        parentItemId: item.parentItemId,
                        description: item.detourGroupName || item.description || "Detour Service",
                        resourceType: "DETOUR",
                        unit: item.unit,
                        quantity: 0,
                        withOperator: false,
                        operatorAmount: 0,
                        narration: null,
                        lineNet: 0,
                        vatAmount: 0,
                        lineTotal: 0,
                        grouped: true,
                    });
                }
                const bucket = buckets.get(item.parentItemId);
                bucket.lineNet = round2(bucket.lineNet + Number(item.lineNet || 0));
                bucket.vatAmount = round2(bucket.vatAmount + Number(item.vatAmount || 0));
                bucket.lineTotal = round2(bucket.lineTotal + Number(item.lineTotal || 0));
                bucket.quantity = Math.max(bucket.quantity, Number(item.quantity || 0));
            } else {
                rest.push(item);
            }
        }
        working = [...rest, ...Array.from(buckets.values())];
    }

    return working.map((item) => {
        const quantity = Number(item.quantity || 0);
        const unit = item.unit || "DAY";
        const unitPrice = Number(item.unitPrice || 0);
        const operatorRate = Number(item.operatorRate || 0);

        let displayUnit = unit;
        let displayQuantity = quantity;
        let displayUnitPrice = unitPrice;
        let displayOperatorRate = operatorRate;

        if (showInDays && unit === "HOUR" && fullDayHours > 0) {
            displayUnit = "DAY";
            displayQuantity = round2(quantity / fullDayHours);
            displayUnitPrice = round2(unitPrice * fullDayHours);
            displayOperatorRate = round2(operatorRate * fullDayHours);
        }

        const showOperatorBreakdown = showOperator && !!item.withOperator && !item.grouped;
        const displayRate = showOperatorBreakdown
            ? displayUnitPrice
            : (item.withOperator ? round2(displayUnitPrice + displayOperatorRate) : displayUnitPrice);

        return {
            ...item,
            narration: showNarration ? (item.narration || null) : null,
            displayUnit,
            displayQuantity,
            displayUnitPrice: displayRate,
            displayOperatorRate: showOperatorBreakdown ? displayOperatorRate : null,
            showOperatorBreakdown,
        };
    });
}

/** Gates the "Show Operator" toggle — nothing to show/hide when no line has one attached. */
export function hasOperatorItems(items) {
    return (items || []).some((i) => !!i.withOperator);
}

/** Gates the "Group Detour Service" toggle. */
export function hasDetourChildren(items) {
    return (items || []).some((i) => !!i.parentItemId);
}

/** Gates the "Show in Days" toggle — nothing to convert when every line is already DAY. */
export function hasHourlyItems(items) {
    return (items || []).some((i) => i.unit === "HOUR");
}

/** Gates the "Show Narration" toggle — nothing to show/hide when no line has one set. */
export function hasNarrationItems(items) {
    return (items || []).some((i) => !!i.narration);
}
