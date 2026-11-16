import { InvoiceForm } from "@/app/Components/invoices/InvoiceForm";
import { PageHeader } from "@/app/Components/ui/page-header";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { Forbidden } from "@/app/Components/common/Forbidden";
import { dbTenant } from "@/app/lib/db";
import { ensureInvoiceColumns, ensureInvoiceTimesheetsTable } from "@/app/lib/invoice-schema";
import { getInvoiceAttachments } from "@/app/lib/invoice-attachments";
import { notFound, redirect } from "next/navigation";

export default async function InvoiceEditPage({ params }) {
    const session = await verifySession();
    if (!session) redirect("/login");

    const canEdit = await verifySessionPermission(session, "Invoices", "Edit");
    if (!canEdit) {
        return <Forbidden module="invoices" action="edit" />;
    }

    const { id: paramId } = await params;
    const id = parseInt(paramId);
    if (isNaN(id)) notFound();

    await ensureInvoiceColumns();
    await ensureInvoiceTimesheetsTable();

    // Fetch Invoice
    const [invRows] = await dbTenant(`
        SELECT i.*,
               c.companyName as customer_companyName, c.id as customer_id, c.email as customer_email,
               p.name as project_name,
               t.timesheetCode, t.periodStart, t.periodEnd, t.overtimeMultiplier, t.holidayMultiplier
        FROM \`invoices\` i
        LEFT JOIN \`customers\` c ON c.id = i.customerId
        LEFT JOIN \`projects\` p ON p.id = i.projectId
        LEFT JOIN \`timesheets\` t ON t.id = i.timesheetId
        WHERE i.id = ? LIMIT 1
    `, [id]);

    if (!invRows || invRows.length === 0) notFound();
    const iRow = invRows[0];

    // Fetch Invoice items
    const [items] = await dbTenant(`SELECT * FROM \`invoice_items\` WHERE invoiceId = ? ORDER BY id ASC`, [id]);

    // Every linked timesheet — falls back to the single legacy one above for an invoice created
    // before invoice_timesheets existed. Each carries the same customer/project shape the
    // singular `timesheet` below always has, since InvoiceForm.jsx's summary card reads it off
    // whichever entry it's showing.
    const [linkedTsRows] = await dbTenant(`
        SELECT t.id, t.timesheetCode, t.periodStart, t.periodEnd
        FROM \`invoice_timesheets\` it
        JOIN \`timesheets\` t ON t.id = it.timesheetId
        WHERE it.invoiceId = ?
        ORDER BY t.periodStart ASC
    `, [id]);
    const customerForDisplay = { id: iRow.customer_id, companyName: iRow.customer_companyName };
    const projectForDisplay = iRow.projectId ? { id: iRow.projectId, name: iRow.project_name } : null;
    const timesheets = (linkedTsRows.length > 0
        ? linkedTsRows
        : (iRow.timesheetId ? [{ id: iRow.timesheetId, timesheetCode: iRow.timesheetCode, periodStart: iRow.periodStart, periodEnd: iRow.periodEnd }] : [])
    ).map((t) => ({ ...t, customer: customerForDisplay, project: projectForDisplay }));

    const attachments = await getInvoiceAttachments(iRow);

    const invoice = {
        ...iRow,
        attachments,
        customer: { id: iRow.customer_id, companyName: iRow.customer_companyName, email: iRow.customer_email },
        project: projectForDisplay,
        // Kept for every existing reader of the singular shape (always the primary/first
        // linked timesheet).
        timesheet: iRow.timesheetId ? {
            id: iRow.timesheetId,
            timesheetCode: iRow.timesheetCode,
            periodStart: iRow.periodStart,
            periodEnd: iRow.periodEnd,
            overtimeMultiplier: iRow.overtimeMultiplier,
            holidayMultiplier: iRow.holidayMultiplier,
            customer: customerForDisplay,
            project: projectForDisplay
        } : null,
        // Full set (1 or more).
        timesheets,
        items: items || [],
    };

    return (
        <div className="flex-1 space-y-4 pt-6">
            <PageHeader title="Edit Invoice" description={`Modify details for invoice ${invoice.invoiceNumber || ""}`} />
            <div className="max-w-7xl mx-auto">
                <InvoiceForm mode="edit" initialData={invoice} />
            </div>
        </div>
    );
}
