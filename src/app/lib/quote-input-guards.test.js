import { describe, it, expect } from "vitest";
import { computeDiscountAmount, computeQuoteTotals, validateQuoteInput, quoteSubtotalBeforeDiscount } from "./quote-helpers";

describe("quote PERCENT discount clamp (audit #3)", () => {
    it("a >100% discount can never exceed the base (was negative total)", () => {
        expect(computeDiscountAmount(1000, "PERCENT", 150)).toBe(1000);
        const t = computeQuoteTotals({ items: [{ quantity: 1, unitPrice: 1000, vatPercentage: 5 }], discountType: "PERCENT", discountValue: 150, vatEnabled: true });
        expect(t.grandTotal).toBe(0);
        expect(t.subtotal).toBe(0);
        const line = computeQuoteTotals({ items: [{ quantity: 1, unitPrice: 1000, discountType: "PERCENT", discountValue: 250, vatPercentage: 0 }], vatEnabled: false });
        expect(line.grandTotal).toBe(0);
    });
    it("valid discounts compute exactly as before", () => {
        expect(computeDiscountAmount(1000, "PERCENT", 10)).toBe(100);
        expect(computeDiscountAmount(1000, "PERCENT", 100)).toBe(1000);
        expect(computeDiscountAmount(1000, "AMOUNT", 250)).toBe(250);
        expect(computeDiscountAmount(1000, "AMOUNT", 2500)).toBe(1000);
        const t = computeQuoteTotals({ items: [{ quantity: 2, unitPrice: 500, vatPercentage: 5 }], discountType: "PERCENT", discountValue: 10, vatEnabled: true });
        expect(t).toMatchObject({ discountAmount: 100, subtotal: 900, vatTotal: 45, grandTotal: 945 });
    });
});

describe("validateQuoteInput", () => {
    const ok = [{ quantity: 1, unitPrice: 10 }];
    it("accepts normal input, blanks and zero", () => {
        expect(validateQuoteInput({ items: ok, discountType: "PERCENT", discountValue: 100 })).toBeNull();
        expect(validateQuoteInput({ items: [{ quantity: "", unitPrice: 0 }], discountType: null, discountValue: undefined })).toBeNull();
        expect(validateQuoteInput({ items: [{ quantity: "2.5", unitPrice: "10", withOperator: true, operatorRate: 5 }], discountType: "AMOUNT", discountValue: 5000 })).toBeNull();
    });
    it("rejects percent over 100 (quote and line level)", () => {
        expect(validateQuoteInput({ items: ok, discountType: "PERCENT", discountValue: 100.01 })).toMatch(/more than 100/);
        expect(validateQuoteInput({ items: [{ quantity: 1, unitPrice: 1, discountType: "PERCENT", discountValue: 101 }] })).toMatch(/Line 1.*more than 100/);
    });
    it("an AMOUNT discount may exceed 100 (it is clamped to the base, not a percentage)", () => {
        expect(validateQuoteInput({ items: ok, discountType: "AMOUNT", discountValue: 500 })).toBeNull();
    });
    it("rejects negative quantity / price / operator rate / discount and non-numbers", () => {
        expect(validateQuoteInput({ items: [{ quantity: -1, unitPrice: 10 }] })).toMatch(/Line 1: quantity/);
        expect(validateQuoteInput({ items: ok.concat([{ quantity: 1, unitPrice: -5 }]) })).toMatch(/Line 2: unit price/);
        expect(validateQuoteInput({ items: [{ quantity: 1, unitPrice: 1, operatorRate: -1 }] })).toMatch(/operator rate/);
        expect(validateQuoteInput({ items: ok, discountType: "AMOUNT", discountValue: -3 })).toMatch(/Discount/);
        expect(validateQuoteInput({ items: [{ quantity: "abc", unitPrice: 1 }] })).toMatch(/quantity/);
    });
});

describe("quoteSubtotalBeforeDiscount (audit #15: printed Subtotal/Discount/VAT/Total add up)", () => {
    it("Subtotal - Discount + VAT === Total for a computed quote", () => {
        const t = computeQuoteTotals({
            items: [{ quantity: 10, unitPrice: 500, withOperator: true, operatorRate: 150, vatPercentage: 5 }, { quantity: 3, unitPrice: 300, discountType: "AMOUNT", discountValue: 50, vatPercentage: 5 }],
            discountType: "PERCENT", discountValue: 10, vatEnabled: true,
        });
        const quote = { subtotal: t.subtotal, discountAmount: t.discountAmount, vatTotal: t.vatTotal, grandTotal: t.grandTotal };
        const printedSubtotal = quoteSubtotalBeforeDiscount(quote);
        expect(Math.round((printedSubtotal - quote.discountAmount + quote.vatTotal) * 100) / 100).toBe(quote.grandTotal);
        expect(printedSubtotal).toBeGreaterThan(quote.subtotal);
    });
    it("no discount: unchanged from the stored subtotal", () => {
        expect(quoteSubtotalBeforeDiscount({ subtotal: 6500, discountAmount: 0 })).toBe(6500);
        expect(quoteSubtotalBeforeDiscount({ subtotal: "6500.00", discountAmount: null })).toBe(6500);
    });
});
