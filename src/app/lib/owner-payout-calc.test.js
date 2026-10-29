import { describe, it, expect } from "vitest";
import { resolveTerms, computeLine, describePayoutTerms } from "./owner-payout-calc";

const settings = { defaultMethod: "FIXED_RATE", defaultRateType: "DAILY", defaultRate: "100.00", defaultPercentage: "60.00", defaultMonthlyAmount: "3000.00" };

describe("resolveTerms - vehicle -> owner -> settings", () => {
    it("uses the tenant default when nothing is overridden", () => {
        expect(resolveTerms({ settings })).toMatchObject({ method: "FIXED_RATE", rateType: "DAILY", rate: 100, source: "settings" });
    });
    it("owner override beats settings; vehicle override beats owner", () => {
        const supplier = { payoutMethod: "PERCENT_OF_BILLED", payoutPercentage: "70.00" };
        expect(resolveTerms({ supplier, settings })).toMatchObject({ method: "PERCENT_OF_BILLED", percentage: 70, source: "owner" });
        const vehicle = { payoutMethod: "FIXED_MONTHLY", payoutMonthlyAmount: "4500" };
        expect(resolveTerms({ vehicle, supplier, settings })).toMatchObject({ method: "FIXED_MONTHLY", monthlyAmount: 4500, source: "vehicle" });
    });
    it("overrides individual amounts without changing the method source", () => {
        const t = resolveTerms({ vehicle: { payoutRate: "250" }, supplier: { payoutRateType: "HOURLY" }, settings });
        expect(t).toMatchObject({ method: "FIXED_RATE", source: "settings", rate: 250, rateType: "HOURLY" });
    });
    it("treats a 0 override as an explicit value, NULL as inherit", () => {
        expect(resolveTerms({ vehicle: { payoutRate: "0" }, settings }).rate).toBe(0);
        expect(resolveTerms({ vehicle: { payoutRate: null }, settings }).rate).toBe(100);
    });
});

const dtl = (date, workedHours = 8) => ({ date, workedHours });

describe("computeLine", () => {
    it("FIXED_RATE daily counts distinct DTL days", () => {
        const terms = resolveTerms({ settings });
        const r = computeLine({ terms, dtls: [dtl("2026-10-01"), dtl("2026-10-02"), dtl("2026-10-02T10:00:00"), dtl("2026-10-03")], periodStart: "2026-10-01", periodEnd: "2026-10-31" });
        expect(r).toMatchObject({ days: 3, amount: 300 });
    });
    it("FIXED_RATE hourly sums worked hours with no multipliers", () => {
        const terms = resolveTerms({ vehicle: { payoutRateType: "HOURLY", payoutRate: "20" }, settings });
        const r = computeLine({ terms, dtls: [dtl("2026-10-01", 10), dtl("2026-10-02", 12.5)], periodStart: "2026-10-01", periodEnd: "2026-10-31" });
        expect(r.hours).toBe(22.5);
        expect(r.amount).toBe(450);
    });
    it("PERCENT_OF_BILLED applies the percentage to the billed amount", () => {
        const terms = resolveTerms({ supplier: { payoutMethod: "PERCENT_OF_BILLED", payoutPercentage: "65" }, settings });
        const r = computeLine({ terms, dtls: [dtl("2026-10-01")], billedAmount: 1234.56, periodStart: "2026-10-01", periodEnd: "2026-10-31" });
        expect(r.amount).toBe(802.46);
        expect(computeLine({ terms, dtls: [dtl("2026-10-01")], billedAmount: 0, periodStart: "2026-10-01", periodEnd: "2026-10-31" }).note).toMatch(/Nothing billed/);
    });
    it("FIXED_MONTHLY pays a full month once when the period covers it", () => {
        const terms = resolveTerms({ vehicle: { payoutMethod: "FIXED_MONTHLY" }, settings });
        const r = computeLine({ terms, dtls: [dtl("2026-10-05"), dtl("2026-10-20")], periodStart: "2026-10-01", periodEnd: "2026-10-31" });
        expect(r.amount).toBe(3000);
    });
    it("FIXED_MONTHLY pro-rates a part month: /30 under FIXED_30, /days-in-month under CALENDAR_MONTH", () => {
        const terms = resolveTerms({ vehicle: { payoutMethod: "FIXED_MONTHLY" }, settings });
        const args = { terms, dtls: [dtl("2026-10-10")], periodStart: "2026-10-01", periodEnd: "2026-10-15" };
        expect(computeLine(args).amount).toBe(1500);                                          // 15 / 30
        expect(computeLine({ ...args, monthlyRateBasis: "CALENDAR_MONTH" }).amount).toBe(1451.61); // 15 / 31
    });
    it("FIXED_MONTHLY skips months with no DTL and handles a period spanning two months", () => {
        const terms = resolveTerms({ vehicle: { payoutMethod: "FIXED_MONTHLY" }, settings });
        const r = computeLine({ terms, dtls: [dtl("2026-09-20"), dtl("2026-10-05")], periodStart: "2026-09-16", periodEnd: "2026-10-31" });
        expect(r.amount).toBe(3000 * (15 / 30) + 3000); // Sep 16-30 = 15 days, Oct full
    });
    it("flags an unconfigured rate instead of silently paying 0", () => {
        const terms = resolveTerms({ settings: { defaultMethod: "FIXED_RATE" } });
        expect(computeLine({ terms, dtls: [dtl("2026-10-01")], periodStart: "2026-10-01", periodEnd: "2026-10-31" })).toMatchObject({ amount: 0, note: "No rate configured" });
    });
});

describe("describePayoutTerms", () => {
    it("says what is paid and where the terms came from", () => {
        expect(describePayoutTerms(resolveTerms({ settings }))).toBe("Fixed rate: 100.00 per day (company default)");
        expect(describePayoutTerms(resolveTerms({ vehicle: { payoutRateType: "HOURLY", payoutRate: "20" }, settings }))).toBe("Fixed rate: 20.00 per hour (company default)");
        expect(describePayoutTerms(resolveTerms({ supplier: { payoutMethod: "PERCENT_OF_BILLED", payoutPercentage: "65" }, settings }))).toBe("65.00% of the amount billed to the customer (owner terms)");
        expect(describePayoutTerms(resolveTerms({ vehicle: { payoutMethod: "FIXED_MONTHLY", payoutMonthlyAmount: "4500" }, settings }))).toBe("Fixed monthly: 4,500.00 per month (vehicle override)");
    });
});
