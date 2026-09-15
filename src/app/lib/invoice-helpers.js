import { dbTenant } from "@/app/lib/db";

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
        case "MATERIAL":
        case "LABOUR":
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
 * Fetch invoice_items enriched with the current vehicleCode and detour template
 * name (via vehicleId / detourBlockId), for PDF grouping (vehicle+operator merge,
 * group-by-detour). Used by: invoices/[id]/route.js, invoices/[id]/send/route.js,
 * invoices/route.js (sendInvoiceNotification), invoices/[id]/page.jsx.
 */
export async function fetchInvoiceItems(invoiceId) {
    const [items] = await dbTenant(`
        SELECT ii.*, v.vehicleCode, dst.name as detourTemplateName
        FROM \`invoice_items\` ii
        LEFT JOIN \`vehicles\` v ON v.id = ii.vehicleId
        LEFT JOIN \`assignment_blocks\` ab ON ab.id = ii.detourBlockId
        LEFT JOIN \`detour_service_templates\` dst ON dst.id = ab.detourTemplateId
        WHERE ii.invoiceId = ?
        ORDER BY ii.id ASC
    `, [invoiceId]);
    return items || [];
}
