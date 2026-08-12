import { QuoteForm } from "@/app/Components/quotes/QuoteForm";
import { PageHeader } from "@/app/Components/ui/page-header";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { Forbidden } from "@/app/Components/common/Forbidden";
import { dbTenant } from "@/app/lib/db";
import { ensureQuoteSchema } from "@/app/lib/quote-schema";
import { fetchQuoteItems } from "@/app/lib/quote-item-helpers";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { Button } from "@/app/Components/ui/button";

export default async function QuoteEditPage({ params, searchParams }) {
    const session = await verifySession();
    if (!session) redirect("/login");

    const canEdit = await verifySessionPermission(session, "Quotes", "Edit");
    if (!canEdit) {
        return <Forbidden module="quotes" action="edit" />;
    }

    const { id: paramId } = await params;
    const id = parseInt(paramId);
    if (isNaN(id)) notFound();

    // Revising a quote (see QuoteActions.jsx's "Revise" button) lands here too,
    // pre-filled from the current revision, but nothing is written to the database
    // — and the current revision isn't touched — until the form is actually
    // submitted and confirmed; QuoteForm's mode="revise" then POSTs the edited
    // values to /api/quotes/[id]/revise, which creates the new revision and flips
    // this one to Superseded atomically. Cancelling out of this page, or simply
    // navigating away, creates nothing.
    const { revise } = (await searchParams) || {};
    const isRevise = revise === "1";

    await ensureQuoteSchema();
    const [rows] = await dbTenant("SELECT * FROM `quotes` WHERE id = ? LIMIT 1", [id]);
    if (!rows || rows.length === 0) notFound();
    const qRow = rows[0];

    if (isRevise) {
        if (!qRow.isCurrent) {
            return (
                <div className="flex-1 flex flex-col items-center justify-center min-h-[60vh] px-4 text-center space-y-4">
                    <h1 className="text-2xl font-bold">This revision can&apos;t be revised</h1>
                    <p className="text-muted-foreground max-w-md">
                        {qRow.quoteNumber} (rev {qRow.revision}) is no longer the current revision.
                    </p>
                    <Button asChild variant="outline"><Link href={`/quotes/${id}`}>Back to Quote</Link></Button>
                </div>
            );
        }
    } else if (["ACCEPTED", "SUPERSEDED"].includes(qRow.status)) {
        return (
            <div className="flex-1 flex flex-col items-center justify-center min-h-[60vh] px-4 text-center space-y-4">
                <h1 className="text-2xl font-bold">This quote can&apos;t be edited</h1>
                <p className="text-muted-foreground max-w-md">
                    {qRow.quoteNumber} is {qRow.status.toLowerCase()} and is locked from further edits.
                    {qRow.status === "ACCEPTED" ? " Create a revision from the quote's detail page if changes are needed." : ""}
                </p>
                <Button asChild variant="outline"><Link href={`/quotes/${id}`}>Back to Quote</Link></Button>
            </div>
        );
    }

    const items = await fetchQuoteItems(id);

    const quote = { ...qRow, items: items || [] };

    return (
        <div className="flex-1 space-y-4 pt-6">
            <PageHeader
                title={isRevise ? "Revise Quote" : "Edit Quote"}
                description={isRevise
                    ? `Create a new revision of ${quote.quoteNumber || ""}`
                    : `Modify details for quote ${quote.quoteNumber || ""}`}
            />
            <div className="max-w-7xl mx-auto">
                <QuoteForm mode={isRevise ? "revise" : "edit"} initialData={quote} />
            </div>
        </div>
    );
}
