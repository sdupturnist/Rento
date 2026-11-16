import { verifySession } from "@/app/lib/auth";
import { dbTenant } from "@/app/lib/db";
import { fetchQuoteItems } from "@/app/lib/quote-item-helpers";
import { ensureQuoteSchema } from "@/app/lib/quote-schema";
import { deriveEffectiveStatus } from "@/app/lib/quote-helpers";
import { assignmentsByQuoteNumbers } from "@/app/lib/assignment-quote";
import { notFound, redirect } from "next/navigation";
import { QuoteDetailClient } from "@/app/Components/quotes/QuoteDetailClient";
import { ActivityLogList } from "@/app/Components/common/ActivityLogList";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { verifySessionPermission } from "@/app/lib/permissions";
import { Forbidden } from "@/app/Components/common/Forbidden";

export default async function QuoteViewPage({ params }) {
    const session = await verifySession();
    if (!session) redirect("/login");

    const canView = await verifySessionPermission(session, "Quotes", "View");
    if (!canView) {
        return <Forbidden module="quotes" action="view" />;
    }
    const canEdit = await verifySessionPermission(session, "Quotes", "Edit");

    const { id: paramId } = await params;
    const id = parseInt(paramId);
    if (isNaN(id)) notFound();

    await ensureQuoteSchema();
    const [rows] = await dbTenant(`
        SELECT q.*,
               c.companyName as customer_companyName, c.id as customer_id, c.email as customer_email,
               c.address as customer_address, c.phone as customer_phone, c.phoneCountryCode as customer_phoneCountryCode,
               c.trn as customer_trn,
               p.name as project_name
        FROM \`quotes\` q
        LEFT JOIN \`customers\` c ON c.id = q.customerId
        LEFT JOIN \`projects\` p ON p.id = q.projectId
        WHERE q.id = ? LIMIT 1
    `, [id]);
    if (!rows || rows.length === 0) notFound();
    const qRow = rows[0];
    const items = await fetchQuoteItems(id);
    const [revisionRows] = await dbTenant(
        "SELECT id, revision, status, isCurrent, createdAt FROM `quotes` WHERE quoteNumber = ? ORDER BY revision ASC",
        [qRow.quoteNumber]
    );

    const linkedAssignments = (await assignmentsByQuoteNumbers([qRow.quoteNumber])).get(qRow.quoteNumber) || [];
    const canViewAssignments = await verifySessionPermission(session, "Assignment", "List View");

    const quote = {
        ...qRow,
        effectiveStatus: deriveEffectiveStatus(qRow),
        customer: {
            id: qRow.customer_id,
            companyName: qRow.customer_companyName,
            email: qRow.customer_email,
            address: qRow.customer_address || null,
            phone: qRow.customer_phone || null,
            phoneCountryCode: qRow.customer_phoneCountryCode || "+971",
            trn: qRow.customer_trn || null,
        },
        project: qRow.projectId ? { id: qRow.projectId, name: qRow.project_name } : null,
        items: items || [],
        revisions: revisionRows || [],
        assignments: linkedAssignments.map((a) => ({
            id: a.id, assignmentCode: a.assignmentCode, status: a.status,
            startDate: a.startDate, endDate: a.endDate, quoteRevision: a.quoteRevision,
        })),
    };

    const companySettings = (await dbTenant("SELECT * FROM `company_settings` LIMIT 1"))[0][0] || { companyName: "My Company" };
    const branding = (await dbTenant("SELECT * FROM `branding_settings` LIMIT 1"))[0][0] || { appName: "RentO" };

    return (<div className="flex-1 space-y-4 pt-6">
            <QuoteDetailClient quote={quote} companySettings={companySettings} branding={branding} canEdit={canEdit} canViewAssignments={canViewAssignments}/>

            <div className="space-y-6 print:space-y-0">
                <div className="w-full print:hidden space-y-4">
                    <Card className="bg-card border border-border rounded-xl">
                        <CardHeader>
                            <CardTitle className="text-sm font-medium">Activity Log</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <ActivityLogList entityType="QUOTE" entityId={quote.id} />
                        </CardContent>
                    </Card>
                </div>
            </div>
        </div>);
}
