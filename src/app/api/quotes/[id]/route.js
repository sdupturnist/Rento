import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { ensureQuoteSchema } from "@/app/lib/quote-schema";
import { computeQuoteTotals, deriveEffectiveStatus, validateQuoteInput } from "@/app/lib/quote-helpers";
import { fetchQuoteItems, insertQuoteItems } from "@/app/lib/quote-item-helpers";
import { canTransitionQuoteStatus, quoteDeleteBlockedMessage } from "@/app/lib/quote-status";
import { publicErrorMessage } from "@/app/lib/errors";

export async function GET(request, { params }) {
    const { id: paramId } = await params;
    const quoteId = parseInt(paramId);
    const session = await verifySession();
    const canView = session ? await verifySessionPermission(session, "Quotes", "View") : false;
    if (!session || !canView) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (isNaN(quoteId)) {
        return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    }
    try {
        await ensureQuoteSchema(request);
        const [rows] = await dbTenant(`
            SELECT q.*,
                   c.companyName as customer_companyName, c.email as customer_email,
                   c.address as customer_address, c.phone as customer_phone, c.phoneCountryCode as customer_phoneCountryCode,
                   c.trn as customer_trn,
                   p.name as project_name
            FROM \`quotes\` q
            LEFT JOIN \`customers\` c ON c.id = q.customerId
            LEFT JOIN \`projects\` p ON p.id = q.projectId
            WHERE q.id = ? LIMIT 1
        `, [quoteId]);

        if (!rows || rows.length === 0) {
            return NextResponse.json({ error: "Quote not found" }, { status: 404 });
        }

        const quote = rows[0];
        const items = await fetchQuoteItems(quoteId);
        const [revisionRows] = await dbTenant(
            "SELECT id, revision, status, isCurrent, createdAt FROM `quotes` WHERE quoteNumber = ? ORDER BY revision ASC",
            [quote.quoteNumber]
        );

        return NextResponse.json({
            ...quote,
            effectiveStatus: deriveEffectiveStatus(quote),
            customer: quote.customerId ? {
                id: quote.customerId,
                companyName: quote.customer_companyName,
                email: quote.customer_email,
                address: quote.customer_address,
                phone: quote.customer_phone,
                phoneCountryCode: quote.customer_phoneCountryCode,
                trn: quote.customer_trn,
            } : null,
            project: quote.projectId ? { id: quote.projectId, name: quote.project_name } : null,
            items: items || [],
            revisions: revisionRows || [],
        });
    } catch (error) {
        console.error("Failed to fetch quote:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}

export async function DELETE(request, { params }) {
    const { id: paramId } = await params;
    const session = await verifySession();
    const canDelete = session ? await verifySessionPermission(session, "Quotes", "Delete") : false;
    if (!session || !canDelete) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const id = parseInt(paramId);
    if (isNaN(id)) {
        return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    }
    try {
        const [rows] = await dbTenant("SELECT id, quoteNumber, revision, status FROM `quotes` WHERE id = ? LIMIT 1", [id]);
        if (!rows || rows.length === 0) {
            return NextResponse.json({ error: "Quote not found" }, { status: 404 });
        }
        const quote = rows[0];
        const blockedMessage = quoteDeleteBlockedMessage(quote.status);
        if (blockedMessage) {
            return NextResponse.json({ error: blockedMessage }, { status: 400 });
        }

        // quote_items cascades on quoteId (ON DELETE CASCADE) — no manual item cleanup needed.
        await dbTenant("DELETE FROM `quotes` WHERE id = ?", [id]);

        await logActivity("QUOTE", id, "DELETE", `Quote ${quote.quoteNumber} (rev ${quote.revision}) deleted.`);
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error("Failed to delete quote:", error);
        return NextResponse.json({ error: publicErrorMessage(error, "Failed to delete quote") }, { status: 500 });
    }
}

export async function PATCH(request, { params }) {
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
        const body = await request.json().catch(() => ({}));
        const { action } = body;

        const [quoteRows] = await dbTenant("SELECT * FROM `quotes` WHERE id = ? LIMIT 1", [id]);
        const quote = quoteRows?.[0];
        if (!quote) {
            return NextResponse.json({ error: "Quote not found" }, { status: 404 });
        }

        if (action === "update-pdf-preferences") {
            const { showOperatorInPdf, groupDetourInPdf, showInDaysInPdf, showNarrationInPdf } = body;
            await dbTenant(`
                UPDATE \`quotes\` SET
                    showOperatorInPdf = ?, groupDetourInPdf = ?, showInDaysInPdf = ?, showNarrationInPdf = ?, updatedAt = NOW()
                WHERE id = ?
            `, [
                showOperatorInPdf !== undefined ? (showOperatorInPdf ? 1 : 0) : quote.showOperatorInPdf,
                groupDetourInPdf !== undefined ? (groupDetourInPdf ? 1 : 0) : quote.groupDetourInPdf,
                showInDaysInPdf !== undefined ? (showInDaysInPdf ? 1 : 0) : quote.showInDaysInPdf,
                showNarrationInPdf !== undefined ? (showNarrationInPdf ? 1 : 0) : quote.showNarrationInPdf,
                id,
            ]);
            const [updRows] = await dbTenant("SELECT * FROM `quotes` WHERE id = ? LIMIT 1", [id]);
            return NextResponse.json(updRows[0]);
        }

        if (action === "update-status") {
            const { status } = body;
            // SUPERSEDED is only ever set by /revise. EXPORTED is reachable here (needed
            // by QuoteActions.jsx's download handler) but is never offered as a manual
            // status choice in the UI — it's purely a "the PDF was downloaded while still
            // a draft" marker, not a decision the user picks from a menu.
            const allowed = ["DRAFT", "EXPORTED", "SENT", "ACCEPTED", "REJECTED"];
            if (!allowed.includes(status)) {
                return NextResponse.json({ error: `status must be one of ${allowed.join(", ")}` }, { status: 400 });
            }
            if (!canTransitionQuoteStatus(quote.status, status)) {
                return NextResponse.json({ error: `A ${String(quote.status).toLowerCase()} quote can't be changed to ${status.toLowerCase()}.` }, { status: 400 });
            }
            const stampField = status === "EXPORTED" ? "exportedAt" : status === "SENT" ? "sentAt" : status === "ACCEPTED" ? "acceptedAt" : status === "REJECTED" ? "rejectedAt" : null;
            await dbTenant(
                `UPDATE \`quotes\` SET status = ?${stampField ? `, \`${stampField}\` = NOW()` : ""}, updatedAt = NOW() WHERE id = ?`,
                [status, id]
            );
            await logActivity("QUOTE", id, "UPDATE", `Quote ${quote.quoteNumber} status changed to ${status}.`);
            const [updRows] = await dbTenant("SELECT * FROM `quotes` WHERE id = ? LIMIT 1", [id]);
            return NextResponse.json(updRows[0]);
        }

        return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    } catch (error) {
        console.error("Failed to update quote:", error);
        return NextResponse.json({ error: publicErrorMessage(error, "Failed to update quote") }, { status: 500 });
    }
}

export async function PUT(request, { params }) {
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
        const body = await request.json().catch(() => ({}));
        const {
            customerId, projectId, date, validUntil, reference, subject, notes, terms,
            discountType, discountValue, vatEnabled: requestedVatEnabled,
            showOperatorInPdf, groupDetourInPdf, showInDaysInPdf, showNarrationInPdf,
            items,
        } = body;

        const [quoteRows] = await dbTenant("SELECT * FROM `quotes` WHERE id = ? LIMIT 1", [id]);
        const quote = quoteRows?.[0];
        if (!quote) {
            return NextResponse.json({ error: "Quote not found" }, { status: 404 });
        }
        if (["ACCEPTED", "SUPERSEDED"].includes(quote.status)) {
            return NextResponse.json({ error: `A ${quote.status.toLowerCase()} quote can't be edited — create a revision instead.` }, { status: 400 });
        }

        const inputError = validateQuoteInput({
            items: Array.isArray(items) ? items : [],
            discountType: discountType !== undefined ? (discountType || null) : quote.discountType,
            discountValue: discountValue !== undefined ? discountValue : quote.discountValue,
        });
        if (inputError) return NextResponse.json({ error: inputError }, { status: 400 });

        const [companyRows] = await dbTenant("SELECT enableVat, vatPercentage, fullDayHours FROM `company_settings` LIMIT 1");
        const companySettings = companyRows?.[0] || {};

        let fullDayHours = Number(quote.fullDayHoursSnapshot || companySettings.fullDayHours || 8);
        const effectiveProjectId = projectId !== undefined ? projectId : quote.projectId;
        if (effectiveProjectId) {
            const [projectRows] = await dbTenant("SELECT fullDayHours FROM `projects` WHERE id = ? LIMIT 1", [effectiveProjectId]);
            if (projectRows?.[0]?.fullDayHours !== null && projectRows?.[0]?.fullDayHours !== undefined) {
                fullDayHours = Number(projectRows[0].fullDayHours);
            }
        }

        const useVat = requestedVatEnabled === undefined ? quote.vatEnabled === 1 : Boolean(requestedVatEnabled && companySettings.enableVat);
        const defaultVatPercentage = Number(companySettings.vatPercentage || 0);

        const updatedQuote = await withTenantTransaction(async (tx) => {
            let computed = null;
            if (Array.isArray(items)) {
                const itemsForCompute = items.map((item) => ({
                    ...item,
                    vatPercentage: item.vatPercentage !== undefined && item.vatPercentage !== null ? Number(item.vatPercentage) : defaultVatPercentage,
                }));
                computed = computeQuoteTotals({
                    items: itemsForCompute,
                    discountType: discountType !== undefined ? discountType : quote.discountType,
                    discountValue: Number(discountValue !== undefined ? discountValue : quote.discountValue || 0),
                    vatEnabled: useVat,
                });

                await tx.execute("DELETE FROM `quote_items` WHERE quoteId = ?", [id]);
                await insertQuoteItems(tx, id, computed.items);
            }

            await tx.execute(`
                UPDATE \`quotes\` SET
                    customerId = ?, projectId = ?, date = ?, validUntil = ?,
                    reference = ?, subject = ?, notes = ?, terms = ?, fullDayHoursSnapshot = ?,
                    discountType = ?, discountValue = ?, discountAmount = ?,
                    subtotal = ?, vatEnabled = ?, vatTotal = ?, grandTotal = ?,
                    showOperatorInPdf = ?, groupDetourInPdf = ?, showInDaysInPdf = ?, showNarrationInPdf = ?,
                    updatedAt = NOW()
                WHERE id = ?
            `, [
                customerId !== undefined ? Number(customerId) : quote.customerId,
                effectiveProjectId || null,
                date ? new Date(date) : quote.date,
                validUntil !== undefined ? (validUntil ? new Date(validUntil) : null) : quote.validUntil,
                reference !== undefined ? reference : quote.reference,
                subject !== undefined ? subject : quote.subject,
                notes !== undefined ? notes : quote.notes,
                terms !== undefined ? terms : quote.terms,
                fullDayHours,
                discountType !== undefined ? (discountType || null) : quote.discountType,
                Number(discountValue !== undefined ? discountValue : quote.discountValue || 0),
                computed ? computed.discountAmount : quote.discountAmount,
                computed ? computed.subtotal : quote.subtotal,
                useVat ? 1 : 0,
                computed ? computed.vatTotal : quote.vatTotal,
                computed ? computed.grandTotal : quote.grandTotal,
                showOperatorInPdf !== undefined ? (showOperatorInPdf ? 1 : 0) : quote.showOperatorInPdf,
                groupDetourInPdf !== undefined ? (groupDetourInPdf ? 1 : 0) : quote.groupDetourInPdf,
                showInDaysInPdf !== undefined ? (showInDaysInPdf ? 1 : 0) : quote.showInDaysInPdf,
                showNarrationInPdf !== undefined ? (showNarrationInPdf ? 1 : 0) : quote.showNarrationInPdf,
                id,
            ]);

            const [updatedRows] = await tx.execute("SELECT * FROM `quotes` WHERE id = ? LIMIT 1", [id]);
            return updatedRows[0];
        });

        await logActivity("QUOTE", id, "UPDATE", `Quote ${quote.quoteNumber} updated.`);
        return NextResponse.json(updatedQuote);
    } catch (error) {
        console.error("Failed to update quote via PUT:", error);
        return NextResponse.json({ error: publicErrorMessage(error, "Failed to update quote") }, { status: 500 });
    }
}
