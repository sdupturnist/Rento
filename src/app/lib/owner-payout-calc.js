// Pure calculator for what is owed to the owner of a THIRD_PARTY vehicle. No DB access here: the statement
// route feeds it the vehicle's DTLs and billed timesheet amount for the period.
//
// Terms resolve per field: vehicle override -> owner (supplier) override -> tenant default (third_party_settings).
// Methods:
//   FIXED_RATE         rate x distinct DTL days (DAILY) or rate x worked hours (HOURLY); flat, no OT / weekend multipliers.
//   PERCENT_OF_BILLED  percentage of what the customer was billed for the vehicle (timesheet_lines.calculatedAmount).
//   FIXED_MONTHLY      monthly amount per calendar month the vehicle worked in; a month the period only partly covers
//                      is pro-rated (covered days / 30 under FIXED_30, / days-in-month under CALENDAR_MONTH).
import { roundMoney } from "./invoice-totals.js";

export const PAYOUT_METHODS = ["FIXED_RATE", "PERCENT_OF_BILLED", "FIXED_MONTHLY"];
export const PAYOUT_RATE_TYPES = ["DAILY", "HOURLY"];

const has = (v) => v !== null && v !== undefined && v !== "";
const firstSet = (...vals) => vals.find(has);

export function resolveTerms({ vehicle = {}, supplier = {}, settings = {} }) {
    const method = firstSet(vehicle.payoutMethod, supplier.payoutMethod, settings.defaultMethod) || "FIXED_RATE";
    const source = has(vehicle.payoutMethod) ? "vehicle" : has(supplier.payoutMethod) ? "owner" : "settings";
    const num = (...vals) => { const v = firstSet(...vals); return has(v) ? Number(v) : 0; };
    return {
        method,
        source,
        rateType: firstSet(vehicle.payoutRateType, supplier.payoutRateType, settings.defaultRateType) || "DAILY",
        rate: num(vehicle.payoutRate, supplier.payoutRate, settings.defaultRate),
        percentage: num(vehicle.payoutPercentage, supplier.payoutPercentage, settings.defaultPercentage),
        monthlyAmount: num(vehicle.payoutMonthlyAmount, supplier.payoutMonthlyAmount, settings.defaultMonthlyAmount),
    };
}

const ymd = (d) => String(d).slice(0, 10);
const utc = (s) => { const [y, m, d] = ymd(s).split("-").map(Number); return Date.UTC(y, m - 1, d); };
const DAY = 86400000;
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-12

// dtls: [{ date, workedHours }]; billedAmount: number; periodStart / periodEnd: 'YYYY-MM-DD' (inclusive).
export function computeLine({ terms, dtls = [], billedAmount = 0, periodStart, periodEnd, monthlyRateBasis = "FIXED_30" }) {
    const dates = new Set(dtls.map((l) => ymd(l.date)));
    const days = dates.size;
    const hours = dtls.reduce((s, l) => s + Number(l.workedHours || 0), 0);
    const result = { days, hours, baseAmount: 0, amount: 0, note: null };

    if (terms.method === "PERCENT_OF_BILLED") {
        result.baseAmount = roundMoney(billedAmount);
        result.amount = roundMoney((result.baseAmount * terms.percentage) / 100);
        if (!terms.percentage) result.note = "No percentage configured";
        else if (!result.baseAmount) result.note = "Nothing billed yet for this period";
        return result;
    }

    if (terms.method === "FIXED_MONTHLY") {
        const start = utc(periodStart), end = utc(periodEnd);
        const monthsWorked = new Map(); // "YYYY-MM" -> true when the vehicle logged a day that month
        for (const d of dates) monthsWorked.set(d.slice(0, 7), true);
        let total = 0, units = 0;
        for (const key of monthsWorked.keys()) {
            const [y, m] = key.split("-").map(Number);
            const monthStart = Date.UTC(y, m - 1, 1), monthEnd = Date.UTC(y, m - 1, daysInMonth(y, m));
            const covered = Math.floor((Math.min(end, monthEnd) - Math.max(start, monthStart)) / DAY) + 1;
            if (covered <= 0) continue;
            const dim = daysInMonth(y, m);
            const fullMonth = covered >= dim;
            const divisor = monthlyRateBasis === "CALENDAR_MONTH" ? dim : 30;
            const fraction = fullMonth ? 1 : Math.min(1, covered / divisor);
            units += fraction;
            total += terms.monthlyAmount * fraction;
        }
        result.baseAmount = roundMoney(units);
        result.amount = roundMoney(total);
        if (!terms.monthlyAmount) result.note = "No monthly amount configured";
        return result;
    }

    // FIXED_RATE
    if (terms.rateType === "HOURLY") {
        result.baseAmount = roundMoney(hours);
        result.amount = roundMoney(terms.rate * hours);
    } else {
        result.baseAmount = days;
        result.amount = roundMoney(terms.rate * days);
    }
    if (!terms.rate) result.note = "No rate configured";
    return result;
}

const money = (n) => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SOURCE_LABELS = { vehicle: "vehicle override", owner: "owner terms", settings: "company default" };

// Human text for resolved terms, e.g. "Fixed rate: 100.00 per day (company default)".
export function describePayoutTerms(terms) {
    if (!terms) return "-";
    const body = terms.method === "PERCENT_OF_BILLED" ? `${money(terms.percentage)}% of the amount billed to the customer`
        : terms.method === "FIXED_MONTHLY" ? `Fixed monthly: ${money(terms.monthlyAmount)} per month`
        : `Fixed rate: ${money(terms.rate)} per ${terms.rateType === "HOURLY" ? "hour" : "day"}`;
    return `${body} (${SOURCE_LABELS[terms.source] || "company default"})`;
}
