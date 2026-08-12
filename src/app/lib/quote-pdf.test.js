import { describe, it, expect } from "vitest";
import { generateQuotePDFBuffer } from "./quote-pdf";

// Full round-trip smoke test: real jsPDF + jspdf-autotable calls, not just the pure
// data helpers. Nothing else in this codebase exercises the PDF libraries under
// vitest (timesheet-pdf.test.js only tests buildDetailedRows, a pure function) —
// this is the first check that the actual doc-building calls don't throw, across
// every display-toggle combination and both the bundled and unbundled detour paths.
function sampleQuote(overrides = {}) {
    return {
        quoteNumber: "QUO-00001",
        revision: 1,
        date: "2026-08-11",
        validUntil: "2026-09-10",
        reference: "REF-1",
        subject: "Site works",
        subtotal: 7500,
        discountType: "PERCENT",
        discountValue: 10,
        discountAmount: 750,
        vatEnabled: true,
        vatTotal: 337.5,
        grandTotal: 7087.5,
        terms: "50% advance, balance on completion.",
        fullDayHoursSnapshot: 8,
        customer: { companyName: "Acme LLC", email: "acme@example.com", address: "Dubai", phone: "5000000", phoneCountryCode: "+971", trn: "100200300" },
        project: { name: "Warehouse Expansion" },
        items: [
            {
                id: 1, resourceType: "VEHICLE", description: "Excavator CAT320", narration: "Includes fuel",
                unit: "DAY", quantity: 10, unitPrice: 500,
                withOperator: true, operatorRate: 150, operatorAmount: 1500, operatorName: "A. Kumar",
                discountAmount: 0, vatPercentage: 5, lineNet: 6500, vatAmount: 325, lineTotal: 6825,
                parentItemId: null,
            },
            {
                id: 2, resourceType: "OPERATOR", description: "Standby Operator", narration: null,
                unit: "HOUR", quantity: 40, unitPrice: 25,
                withOperator: false, operatorRate: 0, operatorAmount: 0,
                discountAmount: 50, vatPercentage: 5, lineNet: 950, vatAmount: 47.5, lineTotal: 997.5,
                parentItemId: null,
            },
            {
                id: 3, resourceType: "VEHICLE", description: "Detour Vehicle Leg", narration: null,
                unit: "DAY", quantity: 3, unitPrice: 300,
                withOperator: false, operatorRate: 0, operatorAmount: 0,
                discountAmount: 0, vatPercentage: 5, lineNet: 900, vatAmount: 45, lineTotal: 945,
                parentItemId: 99, detourGroupName: "Site Transfer Detour",
            },
            {
                id: 4, resourceType: "LABOUR", description: "Detour Labour Leg", narration: null,
                unit: "DAY", quantity: 3, unitPrice: 50,
                withOperator: false, operatorRate: 0, operatorAmount: 0,
                discountAmount: 0, vatPercentage: 5, lineNet: 150, vatAmount: 7.5, lineTotal: 157.5,
                parentItemId: 99, detourGroupName: "Site Transfer Detour",
            },
        ],
        ...overrides,
    };
}

const companySettings = { companyName: "RentO Demo Co", address: "Industrial Area 4", city: "Dubai", country: "UAE", phone: "+971 4 000 0000", companyEmail: "info@example.com", taxNumber: "TRN-1", currencySymbol: "AED", fullDayHours: 8 };
const branding = { appName: "RentO", primaryColor: "#4f46e5" };

describe("quote-pdf - generateQuotePDFBuffer", () => {
    it("produces a non-empty, valid PDF buffer for a representative quote (default options)", async () => {
        const buffer = await generateQuotePDFBuffer(sampleQuote(), companySettings, branding, {});
        expect(Buffer.isBuffer(buffer)).toBe(true);
        expect(buffer.length).toBeGreaterThan(500);
        expect(buffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    });

    it("does not throw across every combination of the four display toggles", async () => {
        const toggleValues = [true, false];
        for (const showOperator of toggleValues) {
            for (const groupDetour of toggleValues) {
                for (const showInDays of toggleValues) {
                    for (const showNarration of toggleValues) {
                        const buffer = await generateQuotePDFBuffer(sampleQuote(), companySettings, branding, { showOperator, groupDetour, showInDays, showNarration });
                        expect(buffer.length).toBeGreaterThan(500);
                    }
                }
            }
        }
    });

    it("REGRESSION: showNarration actually controls whether narration text is printed in the PDF", async () => {
        // jsPDF doesn't compress its content stream by default, so drawn text is a
        // findable literal in the output bytes — a direct check that the toggle has
        // a real effect, not just that the call doesn't throw (the bug that shipped:
        // buildQuoteDisplayItems never touched narration, so this toggle silently did
        // nothing on the on-screen QuoteTemplate; the PDF's OWN separate inline check
        // happened to work, but only because it duplicated logic that belonged in the
        // shared transform — see quote-display.js).
        const withNarration = { ...sampleQuote() };
        const onBuffer = await generateQuotePDFBuffer(withNarration, companySettings, branding, { showNarration: true });
        const offBuffer = await generateQuotePDFBuffer(withNarration, companySettings, branding, { showNarration: false });
        expect(onBuffer.toString("latin1")).toContain("Includes fuel");
        expect(offBuffer.toString("latin1")).not.toContain("Includes fuel");
    });

    it("handles a quote with no discount, no VAT, no terms, no validity date, and a single line", async () => {
        const minimal = sampleQuote({
            validUntil: null, terms: null, vatEnabled: false, vatTotal: 0, discountAmount: 0, discountType: null, discountValue: 0,
            items: [sampleQuote().items[0]],
            subtotal: 6500, grandTotal: 6500,
        });
        const buffer = await generateQuotePDFBuffer(minimal, companySettings, branding, {});
        expect(buffer.length).toBeGreaterThan(500);
    });

    it("handles a customer/project/company with missing optional fields without throwing", async () => {
        const sparse = sampleQuote({ customer: { companyName: "Acme LLC" }, project: null, reference: null, subject: null });
        const buffer = await generateQuotePDFBuffer(sparse, {}, {}, {});
        expect(buffer.length).toBeGreaterThan(500);
    });
});
