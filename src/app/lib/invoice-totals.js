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
