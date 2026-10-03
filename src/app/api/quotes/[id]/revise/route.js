import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { ensureQuoteSchema } from "@/app/lib/quote-schema";
import { computeQuoteTotals, validateQuoteInput } from "@/app/lib/quote-helpers";
import { insertQuoteItems } from "@/app/lib/quote-item-helpers";
import { publicErrorMessage } from "@/app/lib/errors";

/**
 * POST /api/quotes/[id]/revise — creates revision N+1 of a quote from the edited
 * values submitted by QuoteForm's mode="revise" (same payload shape as POST
 * /api/quotes), and flips the source row to SUPERSEDED/isCurrent=0. All inside one
 * transaction so the source and new revision never both read as "current"
 * mid-request, and so nothing is written at all until the user confirms the
 * revise form — merely opening it (or cancelling out of it) creates no revision.
 */
export async function POST(request, { params }) {
    const { id: paramId } = await params;
    const session = await verifySession();
    const canEdit = session ? await verifySessionPermission(session, "Quotes", "Edit") : false;
    if (!session || !canEdit) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const id = parseInt(paramId);
    if (isNaN(id)) {
        return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    }

    try {
        await ensureQuoteSchema(request);
        const [rows] = await dbTenant("SELECT * FROM `quotes` WHERE id = ? LIMIT 1", [id]);
        const source = rows?.[0];
        if (!source) {
            return NextResponse.json({ error: "Quote not found" }, { status: 404 });
        }
        if (!source.isCurrent) {
            return NextResponse.json({ error: "Only the current revision of a quote can be revised" }, { status: 400 });
        }

        const body = await request.json().catch(() => ({}));
        const {
            customerId, projectId, date, validUntil, reference, subject, notes, terms,
            discountType, discountValue, vatEnabled: requestedVatEnabled,
            items,
        } = body;

        if (!customerId) return NextResponse.json({ error: "customerId is required" }, { status: 400 });
        if (!date || isNaN(new Date(date).getTime())) return NextResponse.json({ error: "Valid quote date is required" }, { status: 400 });
        if (validUntil && isNaN(new Date(validUntil).getTime())) return NextResponse.json({ error: "Valid 'valid until' date is required" }, { status: 400 });
        if (!Array.isArray(items) || items.length === 0) return NextResponse.json({ error: "At least one line item is required" }, { status: 400 });
        const inputError = validateQuoteInput({
            items,
            discountType: discountType !== undefined ? (discountType || null) : source.discountType,
            discountValue: discountValue !== undefined ? discountValue : source.discountValue,
        });
        if (inputError) return NextResponse.json({ error: inputError }, { status: 400 });

        const [companyRows] = await dbTenant("SELECT enableVat, vatPercentage, fullDayHours FROM `company_settings` LIMIT 1");
        const companySettings = companyRows?.[0] || {};

        let fullDayHours = Number(source.fullDayHoursSnapshot || companySettings.fullDayHours || 8);
        const effectiveProjectId = projectId !== undefined ? projectId : source.projectId;
        if (effectiveProjectId) {
            const [projectRows] = await dbTenant("SELECT fullDayHours FROM `projects` WHERE id = ? LIMIT 1", [effectiveProjectId]);
            if (projectRows?.[0]?.fullDayHours !== null && projectRows?.[0]?.fullDayHours !== undefined) {
                fullDayHours = Number(projectRows[0].fullDayHours);
            }
        }

        const useVat = requestedVatEnabled === undefined ? source.vatEnabled === 1 : Boolean(requestedVatEnabled && companySettings.enableVat);
        const defaultVatPercentage = Number(companySettings.vatPercentage || 0);

        const itemsForCompute = items.map((item) => ({
            ...item,
            vatPercentage: item.vatPercentage !== undefined && item.vatPercentage !== null ? Number(item.vatPercentage) : defaultVatPercentage,
        }));
        const computed = computeQuoteTotals({
            items: itemsForCompute,
            discountType: discountType !== undefined ? (discountType || null) : source.discountType,
            discountValue: Number(discountValue !== undefined ? discountValue : source.discountValue || 0),
            vatEnabled: useVat,
        });

        const newQuoteId = await withTenantTransaction(async (tx) => {
            const rootId = source.parentQuoteId || source.id;
            const newRevision = source.revision + 1;

            const [result] = await tx.execute(`
                INSERT INTO \`quotes\`
                (quoteNumber, revision, parentQuoteId, isCurrent, date, validUntil, status,
                 customerId, projectId, reference, subject, notes, terms, fullDayHoursSnapshot,
                 discountType, discountValue, discountAmount,
                 subtotal, vatEnabled, vatTotal, grandTotal,
                 showOperatorInPdf, groupDetourInPdf, showInDaysInPdf, showNarrationInPdf,
                 createdAt, updatedAt)
                VALUES (?, ?, ?, 1, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
            `, [
                source.quoteNumber, newRevision, rootId, new Date(date), validUntil ? new Date(validUntil) : null,
                Number(customerId), effectiveProjectId || null, reference || null, subject || null, notes || null, terms || null, fullDayHours,
                discountType !== undefined ? (discountType || null) : source.discountType,
                Number(discountValue !== undefined ? discountValue : source.discountValue || 0),
                computed.discountAmount,
                computed.subtotal, useVat ? 1 : 0, computed.vatTotal, computed.grandTotal,
                source.showOperatorInPdf, source.groupDetourInPdf, source.showInDaysInPdf, source.showNarrationInPdf,
            ]);
            const newId = result.insertId;

            await insertQuoteItems(tx, newId, computed.items);

            await tx.execute("UPDATE `quotes` SET isCurrent = 0, status = 'SUPERSEDED', updatedAt = NOW() WHERE id = ?", [source.id]);

            return newId;
        });

        await logActivity("QUOTE", newQuoteId, "CREATE", `Quote ${source.quoteNumber} revision ${source.revision + 1} created from revision ${source.revision}.`);
        return NextResponse.json({ success: true, quoteId: newQuoteId });
    } catch (error) {
        console.error("Failed to revise quote:", error);
        return NextResponse.json({ error: publicErrorMessage(error, "Failed to revise quote") }, { status: 500 });
    }
}
