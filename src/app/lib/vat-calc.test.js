import { describe, it, expect } from "vitest";
import { resolveVat, cleanTrn } from "./vat-calc";

describe("resolveVat", () => {
    it("not applicable: zero VAT, total equals net", () => {
        expect(resolveVat({ amount: 100, vatApplicable: false, vatPercentage: 5 })).toEqual({ vatApplicable: 0, vatPercentage: 0, vatAmount: 0, totalAmount: 100 });
    });
    it("applies the rate to the net amount", () => {
        expect(resolveVat({ amount: 200, vatApplicable: true, vatPercentage: 5 })).toEqual({ vatApplicable: 1, vatPercentage: 5, vatAmount: 10, totalAmount: 210 });
    });
    it("rounds half away from zero like the invoice maths", () => {
        expect(resolveVat({ amount: 10.1, vatApplicable: 1, vatPercentage: 5 }).vatAmount).toBe(0.51); // 0.505
    });
    it("clamps the rate to 0-100 and tolerates junk", () => {
        expect(resolveVat({ amount: 100, vatApplicable: 1, vatPercentage: 250 }).vatPercentage).toBe(100);
        expect(resolveVat({ amount: 100, vatApplicable: 1, vatPercentage: -3 }).vatAmount).toBe(0);
        expect(resolveVat({ amount: 100, vatApplicable: 1, vatPercentage: "abc" }).totalAmount).toBe(100);
    });
    it("a manual VAT amount overrides the computed one (e.g. the supplier's invoice rounds differently)", () => {
        expect(resolveVat({ amount: 100, vatApplicable: 1, vatPercentage: 5, vatAmount: 5.02 })).toMatchObject({ vatAmount: 5.02, totalAmount: 105.02 });
        expect(resolveVat({ amount: 100, vatApplicable: 1, vatPercentage: 5, vatAmount: "" }).vatAmount).toBe(5);
        expect(resolveVat({ amount: 100, vatApplicable: 1, vatPercentage: 5, vatAmount: -4 }).vatAmount).toBe(0);
    });
});

describe("cleanTrn", () => {
    it("strips whitespace, caps at 64, empty -> null", () => {
        expect(cleanTrn(" 100 2345 6789 0003 ")).toBe("100234567890003");
        expect(cleanTrn("   ")).toBeNull();
        expect(cleanTrn(undefined)).toBeNull();
        expect(cleanTrn("x".repeat(80))).toHaveLength(64);
    });
});
