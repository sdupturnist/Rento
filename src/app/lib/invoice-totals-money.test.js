import { describe, it, expect } from "vitest";
import { roundMoney, computeInvoiceTotals, validateInvoiceAdjustment, findZeroBillingLines, timesheetMultipliersDiffer } from "./invoice-totals";

describe("roundMoney - matches MySQL DECIMAL(x,2) half-away rounding on the decimal text", () => {
    it("rounds .5 cases that binary floats get wrong", () => {
        expect(roundMoney(5.025)).toBe(5.03);   // Math.round(5.025*100)/100 === 5.02
        expect(roundMoney(1.005)).toBe(1.01);
        expect(roundMoney(2.675)).toBe(2.68);
        expect(roundMoney(-5.025)).toBe(-5.03);
    });
    it("leaves 2dp values alone and tolerates junk", () => {
        expect(roundMoney(10.1)).toBe(10.1);
        expect(roundMoney("1234.5")).toBe(1234.5);
        expect(roundMoney(undefined)).toBe(0);
        expect(roundMoney(NaN)).toBe(0);
        expect(roundMoney(1e-12)).toBe(0);
    });
});

describe("computeInvoiceTotals (audit #14)", () => {
    it("subtotal is the sum of the 2dp lines, so printed lines add up (was sum of unrounded values)", () => {
        const lineTotals = [10.004, 10.004, 10.004];
        const unrounded = lineTotals.reduce((a, b) => a + b, 0); // 30.012 -> old subtotal 30.01
        const t = computeInvoiceTotals({ lineTotals, vatEnabled: false, vatPercentage: 0, adjustmentAmount: 0 });
        expect(t.lines).toEqual([10, 10, 10]);
        expect(t.subtotal).toBe(30);
        expect(Math.round(unrounded * 100) / 100).toBe(30.01);
    });
    it("VAT is rounded to 2dp and adjustment is added AFTER VAT (not taxed)", () => {
        const t = computeInvoiceTotals({ lineTotals: [100.5], vatEnabled: true, vatPercentage: 5, adjustmentAmount: -10 });
        expect(t.subtotal).toBe(100.5);
        expect(t.vatAmount).toBe(5.03);              // 5.025 -> 5.03, as MySQL stores it
        expect(t.grandTotal).toBe(95.53);             // 100.5 + 5.03 - 10
    });
    it("VAT off or 0% -> no VAT; whole-number invoices are unchanged", () => {
        expect(computeInvoiceTotals({ lineTotals: [4000, 800], vatEnabled: true, vatPercentage: 0, adjustmentAmount: 0 })).toMatchObject({ subtotal: 4800, vatAmount: 0, grandTotal: 4800 });
        expect(computeInvoiceTotals({ lineTotals: [4000, 800], vatEnabled: false, vatPercentage: 5, adjustmentAmount: 0 })).toMatchObject({ vatAmount: 0, grandTotal: 4800 });
        expect(computeInvoiceTotals({ lineTotals: [4000, 800], vatEnabled: true, vatPercentage: 5, adjustmentAmount: 100 })).toMatchObject({ subtotal: 4800, vatAmount: 240, grandTotal: 5140 });
    });
    it("existing (already 2dp) values give the same totals as the old plain float maths", () => {
        const lines = [1234.56, 99.99, 0.01, 4000];
        const sub = lines.reduce((a, b) => a + b, 0);
        const old = { vat: sub * 5 / 100, grand: sub + sub * 5 / 100 + 25 };
        const t = computeInvoiceTotals({ lineTotals: lines, vatEnabled: true, vatPercentage: 5, adjustmentAmount: 25 });
        expect(t.grandTotal).toBe(Math.round(old.grand * 100) / 100);
        expect(t.vatAmount).toBe(Math.round(old.vat * 100) / 100);
    });
});

describe("validateInvoiceAdjustment", () => {
    it("rejects an adjustment that makes the total negative, accepts zero and positive", () => {
        const t = computeInvoiceTotals({ lineTotals: [1000], vatEnabled: true, vatPercentage: 5, adjustmentAmount: -2000 });
        expect(t.grandTotal).toBe(-950);
        expect(validateInvoiceAdjustment(-2000, t.grandTotal)).toMatch(/negative/);
        expect(validateInvoiceAdjustment(-1050, 0)).toBeNull();
        expect(validateInvoiceAdjustment(0, 1050)).toBeNull();
        expect(validateInvoiceAdjustment(undefined, 1050)).toBeNull();
    });
    it("rejects a non-numeric adjustment", () => {
        expect(validateInvoiceAdjustment("abc", 100)).toMatch(/valid number/);
    });
});

describe("findZeroBillingLines (audit #5 - visible warning, never blocks)", () => {
    it("flags a zero-rate line and a zero-quantity line, ignores billable lines", () => {
        const w = findZeroBillingLines([
            { description: "Excavator - EX1", unitPrice: 0, total: 0, blockType: "VEHICLE" },
            { description: "Operator: Ali", unitPrice: 25, total: 0, blockType: "OPERATOR" },
            { description: "Crane", unitPrice: 100, total: 800, blockType: "VEHICLE" },
        ]);
        expect(w).toHaveLength(2);
        expect(w[0]).toMatch(/Excavator.*rate is 0/);
        expect(w[1]).toMatch(/Operator: Ali.*no billable quantity/);
        expect(findZeroBillingLines([])).toEqual([]);
        expect(findZeroBillingLines(undefined)).toEqual([]);
    });
});

describe("timesheetMultipliersDiffer (audit #13)", () => {
    it("same or defaulted multipliers do not differ; a different OT or holiday multiplier does", () => {
        expect(timesheetMultipliersDiffer([{ overtimeMultiplier: 1.5, holidayMultiplier: 2 }])).toBe(false);
        expect(timesheetMultipliersDiffer([{ overtimeMultiplier: 1.5, holidayMultiplier: 2 }, { overtimeMultiplier: null, holidayMultiplier: null }])).toBe(false);
        expect(timesheetMultipliersDiffer([{ overtimeMultiplier: "1.50", holidayMultiplier: "2.00" }, { overtimeMultiplier: 1.5, holidayMultiplier: 2 }])).toBe(false);
        expect(timesheetMultipliersDiffer([{ overtimeMultiplier: 1.5, holidayMultiplier: 2 }, { overtimeMultiplier: 2, holidayMultiplier: 2 }])).toBe(true);
        expect(timesheetMultipliersDiffer([{ overtimeMultiplier: 1.5, holidayMultiplier: 2 }, { overtimeMultiplier: 1.5, holidayMultiplier: 3 }])).toBe(true);
    });
});
