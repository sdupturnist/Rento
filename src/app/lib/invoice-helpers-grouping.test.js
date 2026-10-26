import { describe, it, expect, vi, beforeEach } from "vitest";

const dbTenant = vi.fn();
vi.mock("@/app/lib/db", () => ({ dbTenant: (...a) => dbTenant(...a) }));

import { fetchAndAggregateTimesheetLines } from "./invoice-helpers";

const opts = { fullDayHours: 8, overtimeMultiplier: 1.5, holidayMultiplier: 2 };
const material = (date, rate, qty, amount) => ({
    blockType: "MATERIAL", date, materialId: 4, materialName: "Sand", quantity: qty, rateSnapshot: rate, calculatedAmount: amount,
    regularHours: 0, overtimeHours: 0, holidayHours: 0,
});
beforeEach(() => dbTenant.mockReset());

describe("IV(a). material/labour grouping includes the rate", () => {
    it("a mid-timesheet price change yields two lines whose totals are the stored amounts", async () => {
        dbTenant.mockResolvedValue([[
            material("2026-06-01", 10, 3, 30), material("2026-06-02", 10, 3, 30), material("2026-06-03", 12, 3, 36),
        ]]);
        const { invoiceItemsData, totalInvoiceAmount } = await fetchAndAggregateTimesheetLines(1, opts);
        expect(invoiceItemsData).toHaveLength(2);
        const [a, b] = invoiceItemsData;
        expect([a.unitPrice, a.days, a.total]).toEqual([10, 2, 60]);
        expect([b.unitPrice, b.days, b.total]).toEqual([12, 1, 36]);
        expect(totalInvoiceAmount).toBe(96);
    });
    it("varying daily quantity at one rate: total is still the sum of stored amounts", async () => {
        dbTenant.mockResolvedValue([[material("2026-06-01", 10, 2, 20), material("2026-06-02", 10, 3, 30), material("2026-06-03", 10, 3, 30)]]);
        const { invoiceItemsData } = await fetchAndAggregateTimesheetLines(1, opts);
        expect(invoiceItemsData).toHaveLength(1);
        expect(invoiceItemsData[0].total).toBe(80);
    });
});

describe("IV(b). bundle invoice line reads the line snapshots, not the live block/template", () => {
    const bundleLine = (date, over = {}) => ({
        blockType: "VEHICLE", date, vehicleId: 1, vehicleCode: "V1", detourBlockId: 9, detourTemplateName: "2 Lane Detour",
        regularHours: 8, overtimeHours: 0, holidayHours: 0, calculatedAmount: 800, rateSnapshot: 100,
        bundleBillingSnapshot: 1, bundlePriceSnapshot: "750.0000", liveBundleBilling: 0, liveBundlePrice: 999, bundleCostPerDay: 500, ...over,
    });
    it("bills days x frozen price even though the live block now says otherwise", async () => {
        dbTenant.mockResolvedValue([[bundleLine("2026-06-01"), bundleLine("2026-06-02")]]);
        const { invoiceItemsData } = await fetchAndAggregateTimesheetLines(1, opts);
        expect(invoiceItemsData).toHaveLength(1);
        expect(invoiceItemsData[0]).toMatchObject({ blockType: "BUNDLE", days: 2, unitPrice: 750, total: 1500 });
    });
    it("a line frozen with bundle billing OFF stays itemised after the live block turns it on", async () => {
        dbTenant.mockResolvedValue([[bundleLine("2026-06-01", { bundleBillingSnapshot: 0, liveBundleBilling: 1 })]]);
        const { invoiceItemsData } = await fetchAndAggregateTimesheetLines(1, opts);
        expect(invoiceItemsData[0].blockType).toBe("VEHICLE");
    });
    it("a legacy line (NULL snapshot) falls back to the live block", async () => {
        dbTenant.mockResolvedValue([[bundleLine("2026-06-01", { bundleBillingSnapshot: null, bundlePriceSnapshot: null, liveBundleBilling: 1, liveBundlePrice: 600 })]]);
        const { invoiceItemsData } = await fetchAndAggregateTimesheetLines(1, opts);
        expect(invoiceItemsData[0]).toMatchObject({ blockType: "BUNDLE", unitPrice: 600, total: 600 });
    });
});

describe("II. MONTHLY vehicle unit price follows the timesheet's basis", () => {
    const monthly = (date) => ({
        blockType: "VEHICLE", date, vehicleId: 1, vehicleCode: "V1", rateSnapshot: 8960, rentTypeSnapshot: "MONTHLY",
        regularHours: 8, overtimeHours: 0, holidayHours: 0, billedHours: 8, calculatedAmount: 320,
    });
    it("FIXED_30 shows rate/30/fullDay, CALENDAR_MONTH the effective hourly price; total is the stored amount either way", async () => {
        dbTenant.mockResolvedValue([[monthly("2026-02-02"), monthly("2026-02-03")]]);
        const fixed = (await fetchAndAggregateTimesheetLines(1, opts)).invoiceItemsData[0];
        expect(fixed.unitPrice).toBeCloseTo(8960 / 30 / 8, 4);
        expect(fixed.total).toBe(640);
        dbTenant.mockResolvedValue([[monthly("2026-02-02"), monthly("2026-02-03")]]);
        const cal = (await fetchAndAccumulate()).invoiceItemsData[0];
        expect(cal.unitPrice).toBe(40);
        expect(cal.total).toBe(640);
    });
    const fetchAndAccumulate = () => fetchAndAggregateTimesheetLines(1, { ...opts, monthlyRateBasis: "CALENDAR_MONTH" });
});
