/**
 * Pure totals math for the Quote module. This is the single source of truth for
 * quote arithmetic — both POST/PUT /api/quotes (authoritative, never trusts a
 * client-submitted total) and QuoteForm.jsx (live display) call into this file,
 * so the two can never disagree.
 *
 * Rounding contract (read before touching the maths below):
 *   Every amount is rounded to 2dp as soon as it is computed. `subtotal` and
 *   `vatTotal` are then defined as the SUM of those already-rounded per-line
 *   values, not computed independently and reconciled — that makes "the printed
 *   lines add up to the printed totals" true by construction. The only place a
 *   rounding *residual* needs explicit handling is apportioning the quote-level
 *   discount pro-rata across lines (step 5); the leftover cent goes to the line
 *   with the largest pre-discount amount so the apportioned shares still sum
 *   exactly to the quote discount.
 *
 * Deliberate divergence from invoices: `invoices.adjustmentAmount` is applied
 * AFTER vat and is never taxed (api/invoices/route.js). A quote discount is
 * applied BEFORE vat, which is the correct tax treatment for a discount — do
 * not "fix" this to match invoices.
 */

/**
 * A quote's EXPIRED status is derived at read time, never stored — the same
 * "derive, don't store" approach the report-status work took for
 * Draft/Approved/Invoiced on timesheets. A quote past its validUntil date is
 * only "expired" while it's still an open offer (DRAFT/EXPORTED/SENT); an
 * ACCEPTED, REJECTED or SUPERSEDED quote keeps its real status regardless of
 * the date — a decision already made is stronger signal than a stale deadline.
 */
export function deriveEffectiveStatus(quote) {
    const validUntil = quote?.validUntil ? new Date(quote.validUntil) : null;
    if (!validUntil || !["DRAFT", "EXPORTED", "SENT"].includes(quote?.status)) return quote?.status;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return validUntil < today ? "EXPIRED" : quote.status;
}

export function round2(value) {
    const n = Number(value) || 0;
    return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * discountType: 'PERCENT' | 'AMOUNT' | null/undefined (no discount).
 * AMOUNT discounts are clamped to the base so a line/quote can never go
 * negative from an over-large fixed discount.
 */
export function computeDiscountAmount(baseAmount, discountType, discountValue) {
    const base = round2(baseAmount);
    if (!discountType || !discountValue) return 0;
    const value = Number(discountValue) || 0;
    if (value <= 0 || base <= 0) return 0;
    // A PERCENT discount is clamped to the base exactly like an AMOUNT one: >100% would
    // otherwise produce a negative line/quote. (validateQuoteInput rejects it at the API;
    // this keeps the maths safe for rows already saved or for any caller that skips it.)
    if (discountType === "PERCENT") return round2(Math.min(base * value / 100, base));
    return round2(Math.min(value, base));
}

const isBlank = (v) => v === undefined || v === null || v === "";

/**
 * Server-side input rules shared by POST/PUT/revise /api/quotes. Returns an error message,
 * or null when the input is acceptable. Negative quantity/price/rate/discount and a PERCENT
 * discount outside 0-100 are rejected (blank = 0, as before).
 */
export function validateQuoteInput({ items, discountType, discountValue }) {
    const bad = (v) => !isBlank(v) && (!Number.isFinite(Number(v)) || Number(v) < 0);
    if (bad(discountValue)) return "Discount must be a number of 0 or more";
    if (discountType === "PERCENT" && !isBlank(discountValue) && Number(discountValue) > 100) {
        return "Discount percentage cannot be more than 100";
    }
    for (let i = 0; i < (items || []).length; i++) {
        const it = items[i] || {};
        const n = i + 1;
        if (bad(it.quantity)) return `Line ${n}: quantity must be a number of 0 or more`;
        if (bad(it.unitPrice)) return `Line ${n}: unit price must be a number of 0 or more`;
        if (bad(it.operatorRate)) return `Line ${n}: operator rate must be a number of 0 or more`;
        if (bad(it.discountValue)) return `Line ${n}: discount must be a number of 0 or more`;
        if (it.discountType === "PERCENT" && !isBlank(it.discountValue) && Number(it.discountValue) > 100) {
            return `Line ${n}: discount percentage cannot be more than 100`;
        }
    }
    return null;
}

/**
 * Subtotal as PRINTED above the "Discount" row. The stored quotes.subtotal is the sum of the
 * lines' lineNet, i.e. already AFTER the quote-level discount, so printing it above a
 * "-Discount" row made Subtotal - Discount + VAT disagree with Total. Display only: stored
 * totals are unchanged.
 */
export function quoteSubtotalBeforeDiscount(quote) {
    return round2(Number(quote?.subtotal || 0) + Number(quote?.discountAmount || 0));
}

/**
 * items: array of {
 *   quantity, unitPrice, withOperator, operatorRate,
 *   discountType, discountValue,   // per-line discount
 *   vatPercentage,                 // per-line VAT %
 * }
 * discountType/discountValue here are the QUOTE-level discount.
 * vatEnabled gates VAT for the whole document (mirrors invoices.vatEnabled) —
 * when false every line's vatAmount is 0 regardless of its own vatPercentage.
 *
 * Returns { items: [...line results, in the same order...], discountAmount,
 * subtotal, vatTotal, grandTotal }.
 */
export function computeQuoteTotals({ items, discountType = null, discountValue = 0, vatEnabled = true }) {
    const source = items || [];

    if (source.length === 0) {
        return { items: [], discountAmount: 0, subtotal: 0, vatTotal: 0, grandTotal: 0 };
    }

    // Step 1-3: per-line gross (vehicle/resource + attached operator, same qty/unit),
    // less the line's own discount.
    const lines = source.map((item) => {
        const quantity = Number(item.quantity) || 0;
        const unitPrice = Number(item.unitPrice) || 0;
        const operatorRate = item.withOperator ? (Number(item.operatorRate) || 0) : 0;
        const operatorAmount = round2(quantity * operatorRate);
        const gross = round2(quantity * unitPrice + operatorAmount);
        const lineDiscountAmount = computeDiscountAmount(gross, item.discountType, item.discountValue);
        const afterLineDiscount = round2(gross - lineDiscountAmount);
        return {
            ...item,
            quantity, unitPrice, operatorRate, operatorAmount,
            gross, lineDiscountAmount, afterLineDiscount,
        };
    });

    // Step 3-4: quote-level discount, computed off the sum of line-discounted amounts.
    const subtotalBeforeQuoteDiscount = round2(lines.reduce((sum, l) => sum + l.afterLineDiscount, 0));
    const quoteDiscountAmount = computeDiscountAmount(subtotalBeforeQuoteDiscount, discountType, discountValue);

    // Step 5: apportion the quote discount pro-rata by line weight. Every line except
    // the largest gets its rounded proportional share; the largest absorbs whatever's
    // left, so shares always sum exactly to quoteDiscountAmount (no drift from
    // independently rounding N-1 shares and hoping the Nth rounds the same way).
    let largestIdx = 0;
    lines.forEach((l, idx) => {
        if (l.afterLineDiscount > lines[largestIdx].afterLineDiscount) largestIdx = idx;
    });

    let allocated = 0;
    const shares = lines.map((l, idx) => {
        if (idx === largestIdx) return null; // filled below
        if (subtotalBeforeQuoteDiscount <= 0 || quoteDiscountAmount <= 0) return 0;
        const share = round2(quoteDiscountAmount * (l.afterLineDiscount / subtotalBeforeQuoteDiscount));
        allocated = round2(allocated + share);
        return share;
    });
    shares[largestIdx] = round2(quoteDiscountAmount - allocated);

    // Step 6-7: VAT per line, then define the rollups as sums of the rounded lines.
    const finalLines = lines.map((l, idx) => {
        const quoteDiscountShare = shares[idx];
        const lineNet = round2(l.afterLineDiscount - quoteDiscountShare);
        const vatPercentage = Number(l.vatPercentage) || 0;
        const vatAmount = vatEnabled ? round2(lineNet * vatPercentage / 100) : 0;
        const lineTotal = round2(lineNet + vatAmount);
        return {
            ...l,
            quoteDiscountShare,
            lineNet,
            vatPercentage,
            vatAmount,
            lineTotal,
        };
    });

    const subtotal = round2(finalLines.reduce((sum, l) => sum + l.lineNet, 0));
    const vatTotal = round2(finalLines.reduce((sum, l) => sum + l.vatAmount, 0));
    const grandTotal = round2(subtotal + vatTotal);

    return {
        items: finalLines,
        discountAmount: quoteDiscountAmount,
        subtotal,
        vatTotal,
        grandTotal,
    };
}
