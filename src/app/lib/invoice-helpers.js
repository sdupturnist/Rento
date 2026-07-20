import { dbTenant } from "@/app/lib/db";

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
