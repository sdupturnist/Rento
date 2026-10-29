// VAT on a purchase-side record (expense / maintenance). `amount` is always the NET (ex-VAT) cost, so every
// existing report that sums `amount` stays correct; VAT and the gross total are stored beside it.
// Same rules as SalesERP: rate clamped to 0-100, VAT = amount x rate / 100 unless a manual VAT amount is given.
import { roundMoney } from "./invoice-totals.js";

export function resolveVat({ amount, vatApplicable, vatPercentage, vatAmount }) {
    const net = roundMoney(amount);
    if (!vatApplicable) return { vatApplicable: 0, vatPercentage: 0, vatAmount: 0, totalAmount: net };
    const rate = Math.min(100, Math.max(0, Number(vatPercentage) || 0));
    const manual = vatAmount !== undefined && vatAmount !== null && vatAmount !== "";
    const vat = manual ? Math.max(roundMoney(vatAmount), 0) : roundMoney((net * rate) / 100);
    return { vatApplicable: 1, vatPercentage: rate, vatAmount: vat, totalAmount: roundMoney(net + vat) };
}

// A TRN is stored without spaces and capped to the column width.
export function cleanTrn(value) {
    return String(value ?? "").replace(/\s+/g, "").slice(0, 64) || null;
}
