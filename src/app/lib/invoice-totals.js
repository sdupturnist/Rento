import { positiveFullDayHours } from "@/app/lib/hour-split";
import { normalizeMonthlyRateBasis } from "@/app/lib/rent-type-snapshot";

/**
 * Recompute an invoice line's `total` server-side from its own quantity/hours
 * fields, using the same per-blockType formula the timesheet-derived preview
 * (api/invoices/preview GET) and the "no body.items" branch of POST/PUT already
 * use. Never trust a client-posted `total` directly — `unitPrice` is the one
 * value InvoiceForm.jsx actually lets a user edit before saving, so it's the
 * only client input multiplied in; everything else (which hours/days factor
 * into the multiplication, and by how much) is re-derived here so a BUNDLE/
 * MATERIAL/LABOUR/OPERATOR line can't silently drop its days/OT/holiday factor
 * the way a blind `quantity * unitPrice` did before.
 */
export function computeInvoiceItemTotal(item, { overtimeMultiplier = 1.5, holidayMultiplier = 2.0 } = {}) {
    const price = Number(item.unitPrice || 0);
    const qty = Number(item.quantity || 0);
    const days = Number(item.days || 0) || 1;
    const regularHours = Number(item.regularHours || 0);
    const overtimeHours = Number(item.overtimeHours || 0);
    const holidayHours = Number(item.holidayHours || 0);
    const billedHoursRaw = item.billedHours != null ? Number(item.billedHours) : null;
    const billedHours = (billedHoursRaw != null && Number.isFinite(billedHoursRaw) && billedHoursRaw >= 0)
        ? billedHoursRaw
        : null;

    switch (item.blockType) {
        case "BUNDLE":
            return days * price;
        case "LABOUR":
            // Person-mode labour (the item's own persisted labourMode — never the live setting)
            // is billed by hours exactly like an operator; quantity-mode labour stays
            // qty * days * price.
            if (item.labourMode === "PERSON") {
                return (regularHours * price)
                    + (overtimeHours * price * overtimeMultiplier)
                    + (holidayHours * price * holidayMultiplier);
            }
            return qty * days * price;
        case "MATERIAL":
            return qty * days * price;
        case "OPERATOR":
            return (regularHours * price)
                + (overtimeHours * price * overtimeMultiplier)
                + (holidayHours * price * holidayMultiplier);
        case "VEHICLE":
        default:
            // VEHICLE (and legacy/blank blockType rows, which have always meant VEHICLE):
            // under Daily billing a short worked day still bills a full day's rent, so
            // billedHours (already day-rate-floored) is what unitPrice must multiply
            // against — falling back to quantity only when billedHours isn't present
            // (non-VEHICLE-shaped data, or a pre-migration row).
            return (billedHours != null ? billedHours : qty) * price;
    }
}

/**
 * Round a money amount to 2dp the way MySQL stores it into a DECIMAL(x,2) column: half away
 * from zero, working on the number's decimal text (so 5.025 -> 5.03, which plain
 * Math.round(5.025 * 100) gets wrong) instead of its binary value.
 */
export function roundMoney(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    const abs = Math.abs(n);
    if (abs < 1e-9) return 0;
    const text = String(abs);
    // Exponent notation (very small/large numbers): fall back to toFixed.
    const rounded = /e/i.test(text) ? Number(abs.toFixed(2)) : Math.round(Number(`${text}e2`)) / 100;
    return n < 0 ? -rounded : rounded;
}

/**
 * Invoice totals from line totals. Every line is rounded to 2dp first (that is what
 * invoice_items.total stores), the subtotal is the sum of those rounded lines, VAT is
 * rounded to 2dp, and the (untaxed) adjustment is added AFTER VAT — the established order.
 * The printed lines therefore always add up to the printed subtotal.
 */
export function computeInvoiceTotals({ lineTotals, vatEnabled, vatPercentage, adjustmentAmount }) {
    const lines = (lineTotals || []).map(roundMoney);
    const subtotal = roundMoney(lines.reduce((s, v) => s + v, 0));
    const vatAmount = vatEnabled ? roundMoney(subtotal * (Number(vatPercentage) || 0) / 100) : 0;
    const adjustment = roundMoney(adjustmentAmount);
    const grandTotal = roundMoney(subtotal + vatAmount + adjustment);
    return { lines, subtotal, vatAmount, adjustmentAmount: adjustment, grandTotal };
}

/**
 * Error message when an adjustment is not a number, or drives the invoice total below zero;
 * null when fine. (The adjustment is applied after VAT, so a large negative one can otherwise
 * produce a negative invoice.)
 */
export function validateInvoiceAdjustment(adjustmentAmount, grandTotal) {
    if (adjustmentAmount !== undefined && adjustmentAmount !== null && adjustmentAmount !== "" && !Number.isFinite(Number(adjustmentAmount))) {
        return "Adjustment must be a valid number";
    }
    if (Number(grandTotal) < 0) {
        return "The adjustment makes the invoice total negative. Reduce the adjustment so the total is zero or more.";
    }
    return null;
}

/**
 * Non-blocking warnings for invoice lines that bill nothing (a zero/missing rate is kept as
 * a snapshot forever, so a vehicle/operator/etc. can silently invoice 0).
 */
export function findZeroBillingLines(items) {
    const warnings = [];
    for (const it of items || []) {
        if (roundMoney(it?.total) === 0) {
            const label = it?.description || it?.blockType || "Line";
            const rateIsZero = !(Number(it?.unitPrice) > 0);
            warnings.push(rateIsZero
                ? `"${label}" bills 0 because its rate is 0 or missing - check the rate before sending.`
                : `"${label}" bills 0 (no billable quantity).`);
        }
    }
    return warnings;
}

/**
 * Whether the selected timesheets use different overtime/holiday multipliers. A combined
 * invoice prices every line with the primary timesheet's multipliers, so mixing them would
 * silently re-price the others. (Null/0 falls back to the same defaults the invoice code uses.)
 */
export function timesheetMultipliersDiffer(timesheets) {
    const list = timesheets || [];
    if (list.length < 2) return false;
    const norm = (t) => [Number(t.overtimeMultiplier || 1.5), Number(t.holidayMultiplier || 2.0)];
    const [ot0, hol0] = norm(list[0]);
    return list.some((t) => {
        const [ot, hol] = norm(t);
        return Math.abs(ot - ot0) > 1e-9 || Math.abs(hol - hol0) > 1e-9;
    });
}


/**
 * Full-day hours an invoice must price with: the one frozen on the timesheet when it was generated
 * (timesheets.fullDayHoursSnapshot), else - legacy timesheets, NULL - the live project override /
 * company value as before. Keeps unitPrice (= rate / fullDayHours) x qty consistent with the timesheet
 * amounts after the company setting is changed.
 */
export function resolveBillingFullDayHours(timesheet, companyFullDayHours) {
    const snap = Number(timesheet?.fullDayHoursSnapshot);
    if (timesheet?.fullDayHoursSnapshot != null && Number.isFinite(snap) && snap > 0) return snap;
    return positiveFullDayHours(timesheet?.project_fullDayHours, Number(companyFullDayHours || 8));
}

/**
 * Monthly-rate basis (FIXED_30 / CALENDAR_MONTH) an invoice must use: the timesheet's frozen
 * snapshot, else - legacy timesheets, NULL - the live company setting (default FIXED_30).
 */
export function resolveBillingMonthlyBasis(timesheet, companyMonthlyRateBasis) {
    return normalizeMonthlyRateBasis(timesheet?.monthlyRateBasisSnapshot ?? companyMonthlyRateBasis);
}

/** Whether the selected timesheets were frozen with different full-day hours / monthly rate basis. */
export function timesheetBillingBasisDiffers(timesheets) {
    const list = timesheets || [];
    if (list.length < 2) return false;
    const fdh = list.map((t) => (t.fullDayHoursSnapshot != null ? Number(t.fullDayHoursSnapshot) : null)).filter((n) => n != null && n > 0);
    const basis = list.map((t) => t.monthlyRateBasisSnapshot).filter((b) => b != null).map(normalizeMonthlyRateBasis);
    return fdh.some((n) => Math.abs(n - fdh[0]) > 1e-9) || basis.some((b) => b !== basis[0]);
}

const lineKey = (it) => [it.blockType || "", it.vehicleId || 0, it.detourBlockId || 0, it.description || ""].join("|");
const sameNum = (a, b, tol) => Math.abs(Number(a || 0) - Number(b || 0)) <= tol;

/**
 * Per posted line: the total the SAME line already had (previewed from the timesheet, or stored on the
 * invoice being re-saved), or null when the line is new or was edited.
 *
 * A line is "unchanged" when an identical baseline line (same blockType/vehicle/detour/description,
 * consumed in order) has the same quantity, unit price, hours and days. Those keep the baseline total
 * instead of being recomputed from the (rounded) unit price: the timesheet-derived total is the sum of
 * each day's own rounded amount, so e.g. 176h x 35.4167 differs from it by a few fils, and re-multiplying
 * on a no-op re-save would drift the line. `tolerance` is the resolution of the baseline's
 * quantity/unitPrice (0.0001 for a 4dp preview, 0.00005 for values read back from DECIMAL(14,4)
 * columns, 0.005 if a database still has the old DECIMAL(10,2)). Only the server-held baseline total
 * is ever reused - a client-posted total is never trusted.
 */
export function findUnchangedLineTotals(items, baselineItems, tolerance = 0.0001) {
    const baselines = (baselineItems || []).map((b) => ({ b, used: false, key: lineKey(b), keyNoDesc: lineKey({ ...b, description: "" }) }));
    const numericMatch = (b, it) =>
        sameNum(b.quantity, it.quantity, tolerance)
        && sameNum(b.unitPrice, it.unitPrice, tolerance)
        && sameNum(b.regularHours, it.regularHours, 1e-6)
        && sameNum(b.overtimeHours, it.overtimeHours, 1e-6)
        && sameNum(b.holidayHours, it.holidayHours, 1e-6)
        && sameNum(b.days, it.days, 1e-6)
        && ((b.billedHours == null) === (it.billedHours == null))
        && (b.billedHours == null || sameNum(b.billedHours, it.billedHours, 1e-6));
    return (items || []).map((it) => {
        const key = lineKey(it);
        const keyNoDesc = lineKey({ ...it, description: "" });
        // Same description first; then the same line with only its TEXT edited (a rename must not re-price it).
        let hit = baselines.find((c) => !c.used && c.key === key && numericMatch(c.b, it));
        if (!hit) hit = baselines.find((c) => !c.used && c.keyNoDesc === keyNoDesc && numericMatch(c.b, it));
        if (!hit) return null;
        hit.used = true;
        const total = Number(hit.b.total);
        return Number.isFinite(total) ? total : null;
    });
}

/**
 * Why an invoice can no longer be edited or deleted, or null when it still can: once an invoice
 * has been e-mailed (sentAt set) or has a SENT / PAID / CANCELLED status the customer (or the
 * books) already hold those numbers, so changing or deleting it would silently diverge from them.
 */
export function invoiceLockedMessage(invoice, action = "edited") {
    const status = String(invoice?.status || "").toUpperCase();
    if (!invoice?.sentAt && !["SENT", "PAID", "CANCELLED"].includes(status)) return null;
    const why = invoice?.sentAt ? "has already been sent to the customer" : `is ${status}`;
    return `Invoice ${invoice?.invoiceNumber || ""} ${why} and can no longer be ${action}. Issue a correction instead of changing it.`.replace(/\s{2,}/g, " ");
}
