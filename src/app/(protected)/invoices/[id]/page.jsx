import { verifySession } from "@/app/lib/auth";
import { dbTenant, dbQuery } from "@/app/lib/db";
import { fetchInvoiceItems } from "@/app/lib/invoice-helpers";
import { ensureInvoiceColumns, ensureInvoiceTimesheetsTable } from "@/app/lib/invoice-schema";
import { getInvoiceAttachments } from "@/app/lib/invoice-attachments";
import { notFound, redirect } from "next/navigation";
import { InvoiceDetailClient } from "@/app/Components/invoices/InvoiceDetailClient";
import { InvoiceReadOnlyDetails } from "@/app/Components/invoices/InvoiceReadOnlyDetails";
import { ActivityLogList } from "@/app/Components/common/ActivityLogList";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { verifySessionPermission } from "@/app/lib/permissions";
import { Forbidden } from "@/app/Components/common/Forbidden";

export default async function InvoiceViewPage({ params }) {
    const session = await verifySession();
    if (!session)
        redirect("/login");

    const canView = await verifySessionPermission(session, "Invoices", "View");
    if (!canView) {
        return <Forbidden module="invoices" action="view" />;
    }

    const canEdit = await verifySessionPermission(session, "Invoices", "Edit");

    const { id: paramId } = await params;
    const id = parseInt(paramId);
    if (isNaN(id))
        notFound();
    await ensureInvoiceColumns();
    await ensureInvoiceTimesheetsTable();
    const [invRows] = await dbTenant(`
        SELECT i.*,
               c.companyName as customer_companyName, c.id as customer_id, c.email as customer_email,
               c.address as customer_address, c.phone as customer_phone, c.phoneCountryCode as customer_phoneCountryCode,
               c.trn as customer_trn,
               p.name as project_name,
               t.timesheetCode
        FROM \`invoices\` i
        LEFT JOIN \`customers\` c ON c.id = i.customerId
        LEFT JOIN \`projects\` p ON p.id = i.projectId
        LEFT JOIN \`timesheets\` t ON t.id = i.timesheetId
        WHERE i.id = ? LIMIT 1
    `, [id]);
    if (!invRows || invRows.length === 0)
        notFound();
    const iRow = invRows[0];
    const items = await fetchInvoiceItems(id);

    // Every linked timesheet — falls back to the single legacy one above for an invoice
    // created before invoice_timesheets existed.
    const [linkedTsRows] = await dbTenant(`
        SELECT t.id, t.timesheetCode, t.periodStart, t.periodEnd
        FROM \`invoice_timesheets\` it
        JOIN \`timesheets\` t ON t.id = it.timesheetId
        WHERE it.invoiceId = ?
        ORDER BY t.periodStart ASC
    `, [id]);
    const timesheets = linkedTsRows.length > 0
        ? linkedTsRows
        : (iRow.timesheetId ? [{ id: iRow.timesheetId, timesheetCode: iRow.timesheetCode, periodStart: iRow.periodStart, periodEnd: iRow.periodEnd }] : []);
    const timesheetIds = timesheets.map((t) => t.id);

    let hasDetourBlocks = false;
    if (timesheetIds.length > 0) {
        const tsPlaceholders = timesheetIds.map(() => "?").join(",");
        const [detourCheck] = await dbTenant(`SELECT COUNT(*) as count FROM \`timesheet_lines\` WHERE timesheetId IN (${tsPlaceholders}) AND detourBlockId IS NOT NULL`, timesheetIds);
        hasDetourBlocks = detourCheck?.[0]?.count > 0;
    }

    const attachments = await getInvoiceAttachments(iRow);

    const invoice = {
        ...iRow,
        attachments,
        hasDetourBlocks,
        customer: {
            id: iRow.customer_id,
            companyName: iRow.customer_companyName,
            email: iRow.customer_email,
            address: iRow.customer_address || null,
            phone: iRow.customer_phone || null,
            phoneCountryCode: iRow.customer_phoneCountryCode || "+971",
            trn: iRow.customer_trn || null
        },
        project: iRow.projectId ? { id: iRow.projectId, name: iRow.project_name } : null,
        // Kept for every existing reader of the singular shape (always the primary/first
        // linked timesheet).
        timesheet: iRow.timesheetId ? { id: iRow.timesheetId, timesheetCode: iRow.timesheetCode } : null,
        // Full set (1 or more).
        timesheets,
        items: items || [],
    };
    const settings = (await dbTenant("SELECT * FROM `invoice_settings` LIMIT 1"))[0][0] || {};
    const companySettings = (await dbTenant("SELECT * FROM `company_settings` LIMIT 1"))[0][0] || { companyName: "My Company" };
    const branding = (await dbTenant("SELECT * FROM `branding_settings` LIMIT 1"))[0][0] || { appName: "RentO" };
    return (<div className="flex-1 space-y-4 pt-6">
            <InvoiceDetailClient invoice={invoice} settings={settings} companySettings={companySettings} branding={branding} canEdit={canEdit}/>

            <div className="space-y-6 print:space-y-0">
                <div className="w-full print:hidden space-y-4">
                    <InvoiceReadOnlyDetails invoice={invoice} />
                    
                    <Card className="bg-card border border-border rounded-xl">
                        <CardHeader>
                            <CardTitle className="text-sm font-medium">Activity Log</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <ActivityLogList entityType="INVOICE" entityId={invoice.id} />
                        </CardContent>
                    </Card>
                </div>
            </div>
        </div>);
}
