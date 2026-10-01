import { describe, it, expect } from "vitest";
import { computeInvoiceItemTotal } from "./invoice-helpers";

describe("computeInvoiceItemTotal", () => {
    it("bills a BUNDLE item as days * price, not quantity * price", () => {
        // Reproduces the exact under-billing scenario found in the audit: a blind
        // quantity*price gave 500 (quantity is always 1 for a bundle) instead of 15,000.
        const total = computeInvoiceItemTotal({
            blockType: "BUNDLE",
            quantity: 1,
            days: 30,
            unitPrice: 500,
        });
        expect(total).toBe(15000);
    });

    it("bills a MATERIAL item as quantity * days * price", () => {
        const total = computeInvoiceItemTotal({
            blockType: "MATERIAL",
            quantity: 2,
            days: 30,
            unitPrice: 100,
        });
        expect(total).toBe(6000);
    });

    it("bills a LABOUR item as quantity * days * price", () => {
        const total = computeInvoiceItemTotal({
            blockType: "LABOUR",
            quantity: 3,
            days: 10,
            unitPrice: 50,
        });
        expect(total).toBe(1500);
    });

    it("bills an OPERATOR item with OT/holiday multipliers, not a flat quantity", () => {
        const total = computeInvoiceItemTotal(
            { blockType: "OPERATOR", regularHours: 8, overtimeHours: 2, holidayHours: 0, unitPrice: 50 },
            { overtimeMultiplier: 1.5, holidayMultiplier: 2.0 }
        );
        // 8*50 + 2*50*1.5 = 400 + 150 = 550, not (8+2)*50 = 500
        expect(total).toBe(550);
    });

    it("bills an OPERATOR item's holiday hours at the holiday multiplier", () => {
        const total = computeInvoiceItemTotal(
            { blockType: "OPERATOR", regularHours: 8, overtimeHours: 0, holidayHours: 8, unitPrice: 50 },
            { overtimeMultiplier: 1.5, holidayMultiplier: 2.0 }
        );
        // 8*50 + 8*50*2.0 = 400 + 800 = 1200
        expect(total).toBe(1200);
    });

    it("bills a VEHICLE item against billedHours (day-rate floored), not actual quantity", () => {
        const total = computeInvoiceItemTotal({
            blockType: "VEHICLE",
            quantity: 4, // actual worked hours on a short Daily-cycle day
            billedHours: 8, // floored to a full day's rent
            unitPrice: 100,
        });
        expect(total).toBe(800);
    });

    it("falls back to quantity for a VEHICLE item with no billedHours", () => {
        const total = computeInvoiceItemTotal({
            blockType: "VEHICLE",
            quantity: 10,
            billedHours: null,
            unitPrice: 100,
        });
        expect(total).toBe(1000);
    });

    it("falls back to quantity for a legacy/blank blockType (treated as VEHICLE)", () => {
        const total = computeInvoiceItemTotal({
            blockType: null,
            quantity: 5,
            unitPrice: 200,
        });
        expect(total).toBe(1000);
    });

    it("ignores a negative or non-finite billedHours instead of producing a negative total", () => {
        const negative = computeInvoiceItemTotal({ blockType: "VEHICLE", quantity: 6, billedHours: -5, unitPrice: 100 });
        expect(negative).toBe(600);
        const nan = computeInvoiceItemTotal({ blockType: "VEHICLE", quantity: 6, billedHours: NaN, unitPrice: 100 });
        expect(nan).toBe(600);
    });

    it("bills person-mode LABOUR like an operator (reg/OT/holiday hours), ignoring days", () => {
        const total = computeInvoiceItemTotal(
            { blockType: "LABOUR", labourMode: "PERSON", quantity: 12, days: 3, unitPrice: 10, regularHours: 8, overtimeHours: 2, holidayHours: 2 },
            { overtimeMultiplier: 1.5, holidayMultiplier: 2 }
        );
        expect(total).toBe(8 * 10 + 2 * 10 * 1.5 + 2 * 10 * 2);
    });

    it("keeps quantity-mode LABOUR as quantity * days * price", () => {
        const base = { blockType: "LABOUR", quantity: 4, days: 5, unitPrice: 100, regularHours: 0, overtimeHours: 0, holidayHours: 0 };
        expect(computeInvoiceItemTotal({ ...base, labourMode: "QUANTITY" })).toBe(2000);
        // legacy rows with no snapshot behave as quantity mode
        expect(computeInvoiceItemTotal({ ...base, labourMode: null })).toBe(2000);
    });
});
