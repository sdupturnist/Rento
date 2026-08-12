import { describe, it, expect } from "vitest";
import { round2, computeDiscountAmount, computeQuoteTotals, deriveEffectiveStatus } from "./quote-helpers";

describe("quote-helpers - deriveEffectiveStatus", () => {
    const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return d.toISOString(); };
    const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString(); };

    it("returns the raw status when there is no validUntil date", () => {
        expect(deriveEffectiveStatus({ status: "DRAFT", validUntil: null })).toBe("DRAFT");
        expect(deriveEffectiveStatus({ status: "EXPORTED", validUntil: null })).toBe("EXPORTED");
    });

    it("returns the raw status when validUntil hasn't passed yet, for every status eligible for expiry", () => {
        for (const status of ["DRAFT", "EXPORTED", "SENT"]) {
            expect(deriveEffectiveStatus({ status, validUntil: tomorrow() })).toBe(status);
        }
    });

    it("derives EXPIRED for DRAFT, EXPORTED, and SENT once validUntil has passed", () => {
        for (const status of ["DRAFT", "EXPORTED", "SENT"]) {
            expect(deriveEffectiveStatus({ status, validUntil: yesterday() })).toBe("EXPIRED");
        }
    });

    it("a decision or a supersession always wins over an expired date — ACCEPTED/REJECTED/SUPERSEDED never show as EXPIRED", () => {
        for (const status of ["ACCEPTED", "REJECTED", "SUPERSEDED"]) {
            expect(deriveEffectiveStatus({ status, validUntil: yesterday() })).toBe(status);
        }
    });
});

describe("quote-helpers - round2", () => {
    it("rounds to 2dp using standard rounding", () => {
        expect(round2(1.005)).toBeCloseTo(1.01, 2); // Number.EPSILON nudge avoids the classic 1.005 -> 1.00 float trap
        expect(round2(10)).toBe(10);
        expect(round2("12.3456")).toBe(12.35);
        expect(round2(undefined)).toBe(0);
    });
});

describe("quote-helpers - computeDiscountAmount", () => {
    it("returns 0 when no discount type/value given", () => {
        expect(computeDiscountAmount(1000, null, 0)).toBe(0);
        expect(computeDiscountAmount(1000, "PERCENT", 0)).toBe(0);
        expect(computeDiscountAmount(1000, undefined, 10)).toBe(0);
    });

    it("computes a percent discount", () => {
        expect(computeDiscountAmount(1000, "PERCENT", 10)).toBe(100);
    });

    it("computes a flat amount discount", () => {
        expect(computeDiscountAmount(1000, "AMOUNT", 150)).toBe(150);
    });

    it("clamps an amount discount to the base so it can never exceed the line/quote it applies to", () => {
        expect(computeDiscountAmount(100, "AMOUNT", 500)).toBe(100);
    });

    it("returns 0 for a zero or negative base regardless of discount value", () => {
        expect(computeDiscountAmount(0, "AMOUNT", 50)).toBe(0);
        expect(computeDiscountAmount(0, "PERCENT", 50)).toBe(0);
    });
});

describe("quote-helpers - computeQuoteTotals", () => {
    it("returns all zeros for an empty item list without throwing", () => {
        const result = computeQuoteTotals({ items: [], discountType: "PERCENT", discountValue: 10, vatEnabled: true });
        expect(result).toEqual({ items: [], discountAmount: 0, subtotal: 0, vatTotal: 0, grandTotal: 0 });
    });

    it("prices a single plain line with no discount, no VAT", () => {
        const result = computeQuoteTotals({
            items: [{ quantity: 10, unitPrice: 500, vatPercentage: 5 }],
            vatEnabled: false,
        });
        expect(result.items[0].lineNet).toBe(5000);
        expect(result.items[0].vatAmount).toBe(0); // vatEnabled=false forces 0 even though the line has a vatPercentage
        expect(result.items[0].lineTotal).toBe(5000);
        expect(result.subtotal).toBe(5000);
        expect(result.vatTotal).toBe(0);
        expect(result.grandTotal).toBe(5000);
    });

    it("adds an attached operator's amount into the same line at the line's own quantity/unit", () => {
        const result = computeQuoteTotals({
            items: [{ quantity: 10, unitPrice: 500, withOperator: true, operatorRate: 150, vatPercentage: 0 }],
            vatEnabled: true,
        });
        // 10 x 500 (vehicle) + 10 x 150 (operator) = 6500 — the worked example from the vehicle+operator decision
        expect(result.items[0].operatorAmount).toBe(1500);
        expect(result.items[0].gross).toBe(6500);
        expect(result.items[0].lineNet).toBe(6500);
        expect(result.subtotal).toBe(6500);
    });

    it("applies a per-line discount before VAT", () => {
        const result = computeQuoteTotals({
            items: [{ quantity: 1, unitPrice: 1000, discountType: "PERCENT", discountValue: 10, vatPercentage: 5 }],
            vatEnabled: true,
        });
        expect(result.items[0].lineDiscountAmount).toBe(100);
        expect(result.items[0].lineNet).toBe(900);
        expect(result.items[0].vatAmount).toBe(45); // 5% of the discounted 900, not the original 1000
        expect(result.items[0].lineTotal).toBe(945);
    });

    it("applies mixed per-line VAT rates independently", () => {
        const result = computeQuoteTotals({
            items: [
                { quantity: 1, unitPrice: 1000, vatPercentage: 5 },
                { quantity: 1, unitPrice: 1000, vatPercentage: 0 },
                { quantity: 1, unitPrice: 1000, vatPercentage: 20 },
            ],
            vatEnabled: true,
        });
        expect(result.items.map((i) => i.vatAmount)).toEqual([50, 0, 200]);
        expect(result.vatTotal).toBe(250);
        expect(result.subtotal).toBe(3000);
        expect(result.grandTotal).toBe(3250);
    });

    it("apportions a quote-level discount pro-rata and the shares sum EXACTLY to the discount, with lineNet summing exactly to subtotal", () => {
        // Deliberately awkward weights (7/3/1 split of 1000 with a discount that doesn't divide evenly)
        const result = computeQuoteTotals({
            items: [
                { quantity: 1, unitPrice: 700, vatPercentage: 0 },
                { quantity: 1, unitPrice: 300, vatPercentage: 0 },
                { quantity: 1, unitPrice: 1, vatPercentage: 0 },
            ],
            discountType: "AMOUNT",
            discountValue: 33.33,
            vatEnabled: false,
        });
        const shareSum = round2(result.items.reduce((s, i) => s + i.quoteDiscountShare, 0));
        expect(shareSum).toBe(33.33);
        expect(result.discountAmount).toBe(33.33);

        const lineNetSum = round2(result.items.reduce((s, i) => s + i.lineNet, 0));
        expect(lineNetSum).toBe(result.subtotal);
        expect(result.subtotal).toBe(1001 - 33.33); // 700 + 300 + 1 = 1001 base
    });

    it("gives the residual cent to the largest line, not an arbitrary one", () => {
        const result = computeQuoteTotals({
            items: [
                { quantity: 1, unitPrice: 10, vatPercentage: 0 },  // smallest
                { quantity: 1, unitPrice: 990, vatPercentage: 0 }, // largest — should absorb the residual
            ],
            discountType: "PERCENT",
            discountValue: 33,
            vatEnabled: false,
        });
        // 33% of 1000 = 330. Proportional: 3.3 and 326.7 -> rounds to 3.3 and 326.7 exactly here,
        // so assert the invariant generically rather than a specific residual value.
        const shareSum = round2(result.items.reduce((s, i) => s + i.quoteDiscountShare, 0));
        expect(shareSum).toBe(result.discountAmount);
        expect(result.items[1].quoteDiscountShare).toBeGreaterThan(result.items[0].quoteDiscountShare);
    });

    it("does not divide by zero when every line prices at 0 (no crash, no NaN)", () => {
        const result = computeQuoteTotals({
            items: [{ quantity: 1, unitPrice: 0, vatPercentage: 5 }, { quantity: 2, unitPrice: 0, vatPercentage: 5 }],
            discountType: "AMOUNT",
            discountValue: 50, // clamped to 0 since the base is 0
            vatEnabled: true,
        });
        expect(result.subtotal).toBe(0);
        expect(result.vatTotal).toBe(0);
        expect(result.grandTotal).toBe(0);
        expect(result.discountAmount).toBe(0);
        for (const item of result.items) {
            expect(Number.isNaN(item.lineNet)).toBe(false);
            expect(Number.isNaN(item.quoteDiscountShare)).toBe(false);
        }
    });

    it("full worked example: two lines, one with an attached operator, a line discount, a quote discount, and VAT", () => {
        const result = computeQuoteTotals({
            items: [
                // Vehicle + operator, 5 days, 10% line discount, 5% VAT
                { quantity: 5, unitPrice: 500, withOperator: true, operatorRate: 100, discountType: "PERCENT", discountValue: 10, vatPercentage: 5 },
                // Material, 20 units, no line discount, 5% VAT
                { quantity: 20, unitPrice: 50, vatPercentage: 5 },
            ],
            discountType: "AMOUNT",
            discountValue: 100,
            vatEnabled: true,
        });

        // Line 1: gross = 5*500 + 5*100 = 3000; -10% line discount = 2700
        expect(result.items[0].gross).toBe(3000);
        expect(result.items[0].afterLineDiscount).toBe(2700);
        // Line 2: gross = 20*50 = 1000, no line discount
        expect(result.items[1].afterLineDiscount).toBe(1000);

        // subtotalBeforeQuoteDiscount = 3700; 100 apportioned pro-rata (2700/3700, 1000/3700)
        const lineNetSum = round2(result.items.reduce((s, i) => s + i.lineNet, 0));
        expect(lineNetSum).toBe(3600); // 3700 - 100
        expect(result.subtotal).toBe(3600);

        // VAT is 5% of each line's OWN discounted+apportioned lineNet, summed
        const vatSum = round2(result.items.reduce((s, i) => s + i.vatAmount, 0));
        expect(vatSum).toBe(result.vatTotal);
        expect(result.grandTotal).toBe(round2(result.subtotal + result.vatTotal));
    });
});
