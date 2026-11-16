import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";

import { ensureInvoiceColumns, ensureInvoiceTimesheetsTable } from "@/app/lib/invoice-schema";
import { fetchInvoiceItems, computeInvoiceItemTotal } from "@/app/lib/invoice-helpers";
import { deleteFilesByUrl } from "@/app/lib/storage";
import { AppError, publicErrorMessage } from "@/app/lib/errors";
import { roundMoney, computeInvoiceTotals, validateInvoiceAdjustment, findUnchangedLineTotals, invoiceLockedMessage } from "@/app/lib/invoice-totals";
import { attachmentUrlError } from "@/app/lib/upload-url";
import { getInvoiceAttachments, normalizeAttachmentsInput, replaceInvoiceAttachments, removedAttachmentPaths, legacyBodyToAttachments } from "@/app/lib/invoice-attachments";

export async function GET(request, { params }) {
    const { id: paramId } = await params;
    const invoiceId = parseInt(paramId);
    const session = await verifySession();
    const canView = session ? await verifySessionPermission(session, "Invoices", "View") : false;
    if (!session || !canView) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (isNaN(invoiceId)) {
        return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    }
    try {
        await ensureInvoiceColumns(request);
        await ensureInvoiceTimesheetsTable();
        const [rows] = await dbTenant(`
            SELECT i.*,
                   c.companyName as customer_companyName, c.email as customer_email,
                   c.address as customer_address, c.phone as customer_phone, c.phoneCountryCode as customer_phoneCountryCode,
                   c.trn as customer_trn,
                   p.name as project_name,
                   t.timesheetCode as timesheet_timesheetCode
            FROM \`invoices\` i
            LEFT JOIN \`customers\` c ON c.id = i.customerId
            LEFT JOIN \`projects\` p ON p.id = i.projectId
            LEFT JOIN \`timesheets\` t ON t.id = i.timesheetId
            WHERE i.id = ? LIMIT 1
        `, [invoiceId]);

        if (!rows || rows.length === 0) {
            return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
        }

        const invoice = rows[0];
        const items = await fetchInvoiceItems(invoiceId);

        // Every linked timesheet — falls back to the single legacy timesheet above for an
        // invoice created before invoice_timesheets existed.
        const [linkedTsRows] = await dbTenant(`
            SELECT t.id, t.timesheetCode, t.periodStart, t.periodEnd
            FROM \`invoice_timesheets\` it
            JOIN \`timesheets\` t ON t.id = it.timesheetId
            WHERE it.invoiceId = ?
            ORDER BY t.periodStart ASC
        `, [invoiceId]);
        const timesheets = linkedTsRows.length > 0
            ? linkedTsRows
            : (invoice.timesheetId ? [{ id: invoice.timesheetId, timesheetCode: invoice.timesheet_timesheetCode, periodStart: invoice.periodStart, periodEnd: invoice.periodEnd }] : []);
        const timesheetIds = timesheets.map((t) => t.id);

        let hasDetourBlocks = false;
        if (timesheetIds.length > 0) {
            const tsPlaceholders = timesheetIds.map(() => "?").join(",");
            const [detourCheck] = await dbTenant(`SELECT COUNT(*) as count FROM \`timesheet_lines\` WHERE timesheetId IN (${tsPlaceholders}) AND detourBlockId IS NOT NULL`, timesheetIds);
            hasDetourBlocks = detourCheck?.[0]?.count > 0;
        }

        const attachments = await getInvoiceAttachments(invoice);

        return NextResponse.json({
            ...invoice,
            attachments,
            hasDetourBlocks,
            customer: invoice.customerId ? {
                id: invoice.customerId,
                companyName: invoice.customer_companyName,
                email: invoice.customer_email,
                address: invoice.customer_address,
                phone: invoice.customer_phone,
                phoneCountryCode: invoice.customer_phoneCountryCode,
                trn: invoice.customer_trn
            } : null,
            project: invoice.projectId ? { id: invoice.projectId, name: invoice.project_name } : null,
            // Kept for every existing reader of the singular shape (always the primary/first
            // linked timesheet).
            timesheet: invoice.timesheetId ? { id: invoice.timesheetId, timesheetCode: invoice.timesheet_timesheetCode } : null,
            // Full set (1 or more).
            timesheets,
            items: items || []
        });
    }
    catch (error) {
        console.error("Failed to fetch invoice", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}

export async function DELETE(request, { params }) {
    const { id: paramId } = await params;
    const session = await verifySession();
    const canDelete = session ? await verifySessionPermission(session, "Invoices", "Delete") : false;
    if (!session || !canDelete) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const id = parseInt(paramId);
    if (isNaN(id)) {
        return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    }
    try {
        await ensureInvoiceColumns(request);
        const [rows] = await dbTenant(`
            SELECT i.id, i.timesheetId, i.invoiceNumber, i.status, i.sentAt, i.attachmentPath, i.lpoAttachmentPath, t.timesheetCode
            FROM \`invoices\` i
            LEFT JOIN \`timesheets\` t ON t.id = i.timesheetId
            WHERE i.id = ? LIMIT 1
        `, [id]);

        if (!rows || rows.length === 0) {
            return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
        }
        const invoice = rows[0];
        const lockedMsg = invoiceLockedMessage(invoice, "deleted");
        if (lockedMsg) return NextResponse.json({ error: lockedMsg }, { status: 409 });
        // Read before the delete: invoice_attachments rows go with it (ON DELETE CASCADE).
        const storedAttachments = await getInvoiceAttachments(invoice);

        // Every linked timesheet needs unlocking, not just the primary one on
        // invoice.timesheetId — falls back to the single legacy id for an invoice created
        // before invoice_timesheets existed.
        const [linkedTsRows] = await dbTenant(
            "SELECT timesheetId, (SELECT timesheetCode FROM `timesheets` WHERE id = it.timesheetId) as timesheetCode FROM `invoice_timesheets` it WHERE invoiceId = ?",
            [id]
        );
        const timesheetIds = linkedTsRows.length > 0
            ? linkedTsRows.map((r) => r.timesheetId)
            : (invoice.timesheetId ? [invoice.timesheetId] : []);
        const timesheetCodes = linkedTsRows.length > 0
            ? linkedTsRows.map((r) => r.timesheetCode).join(", ")
            : (invoice.timesheetCode || "");

        await withTenantTransaction(async (tx) => {
            await tx.execute(`DELETE FROM \`invoice_items\` WHERE invoiceId = ?`, [id]);
            // invoice_timesheets rows are removed automatically (ON DELETE CASCADE on invoiceId).
            await tx.execute(`DELETE FROM \`invoices\` WHERE id = ?`, [id]);

            if (timesheetIds.length > 0) {
                const tsPlaceholders = timesheetIds.map(() => "?").join(",");
                await tx.execute(
                    `UPDATE \`timesheets\` SET status = 'EXPORTED' WHERE id IN (${tsPlaceholders})`,
                    timesheetIds
                );
            }
        });

        const invoiceFileUrls = [...new Set([invoice.attachmentPath, invoice.lpoAttachmentPath, ...storedAttachments.map((a) => a.filePath)].filter(Boolean))];
        if (invoiceFileUrls.length > 0) {
            await deleteFilesByUrl(invoiceFileUrls);
        }

        await logActivity("INVOICE", id, "DELETE", `Invoice ${invoice.invoiceNumber} deleted. Timesheet${timesheetIds.length > 1 ? "s" : ""} ${timesheetCodes} unlocked.`);
        for (const tsId of timesheetIds) {
            await logActivity("TIMESHEET", tsId, "UNLOCKED", `Timesheet unlocked after invoice ${invoice.invoiceNumber} deletion.`);
        }
        return NextResponse.json({ success: true });
    }
    catch (error) {
        console.error("Failed to delete invoice:", error);
        return NextResponse.json({ error: publicErrorMessage(error, "Failed to delete invoice") }, { status: 500 });
    }
}

export async function PATCH(request, { params }) {
    const { id: paramId } = await params;
    const session = await verifySession();
    const canEdit = session ? await verifySessionPermission(session, "Invoices", "Edit") : false;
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

        const [invoiceRows] = await dbTenant("SELECT * FROM `invoices` WHERE id = ? LIMIT 1", [id]);
        const invoice = invoiceRows?.[0];
        if (!invoice) {
            return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
        }

        // Attachment update
        if (action === "update-attachment") {
            const { lpoNumber, lpoAttachmentPath, lpoAttachmentName } = body;
            const previousAttachments = await getInvoiceAttachments(invoice);
            // Older single-file shape -> list; a request with neither leaves the files as they are.
            // In this action the old shape always meant "null = keep the stored file" (it used ??).
            const legacyBody = body.attachmentPath == null ? { ...body, attachmentPath: undefined } : body;
            const requested = Array.isArray(body.attachments)
                ? body.attachments
                : (legacyBodyToAttachments(legacyBody, previousAttachments) ?? previousAttachments);
            const { list, error: listErr } = normalizeAttachmentsInput(requested, previousAttachments);
            if (listErr) return NextResponse.json({ error: listErr }, { status: 400 });
            const finalLpoAttachmentPath = lpoAttachmentPath ?? invoice.lpoAttachmentPath;
            const lpoErr = attachmentUrlError(lpoAttachmentPath, invoice.lpoAttachmentPath, "LPO attachment");
            if (lpoErr) return NextResponse.json({ error: lpoErr }, { status: 400 });

            await withTenantTransaction(async (tx) => {
                const exec = (sql, p) => tx.execute(sql, p);
                await exec(`
                    UPDATE \`invoices\` SET lpoNumber = ?, lpoAttachmentPath = ?, lpoAttachmentName = ?, updatedAt = NOW()
                    WHERE id = ?
                `, [lpoNumber ?? invoice.lpoNumber, finalLpoAttachmentPath, lpoAttachmentName ?? invoice.lpoAttachmentName, id]);
                await replaceInvoiceAttachments(exec, id, list, {
                    previousAttachments,
                    keepSigned: {
                        isSignedTimesheet: body.isSignedTimesheet !== undefined ? body.isSignedTimesheet : invoice.isSignedTimesheet,
                        signatureDate: body.signatureDate !== undefined ? body.signatureDate : invoice.signatureDate,
                    },
                });
            });

            const replacedUrls = [
                ...removedAttachmentPaths(previousAttachments, list),
                invoice.lpoAttachmentPath && invoice.lpoAttachmentPath !== finalLpoAttachmentPath ? invoice.lpoAttachmentPath : null,
            ].filter(Boolean);
            if (replacedUrls.length > 0) {
                await deleteFilesByUrl(replacedUrls);
            }

            await logActivity("INVOICE", id, "UPDATE", `Invoice ${invoice.invoiceNumber} attachments updated (${list.length} file${list.length === 1 ? "" : "s"}, ${list.filter((a) => a.isSignedTimesheet).length} signed timesheet${list.filter((a) => a.isSignedTimesheet).length === 1 ? "" : "s"}).`);
            const [updRows] = await dbTenant("SELECT * FROM `invoices` WHERE id = ? LIMIT 1", [id]);
            return NextResponse.json({ ...updRows[0], attachments: await getInvoiceAttachments(updRows[0]) });
        }

        // PDF display preferences (Show Operator / Group Detour Service)
        if (action === "update-pdf-preferences") {
            const { showOperatorInPdf, groupDetourInPdf } = body;
            await dbTenant(`
                UPDATE \`invoices\` SET showOperatorInPdf = ?, groupDetourInPdf = ?, updatedAt = NOW()
                WHERE id = ?
            `, [showOperatorInPdf ? 1 : 0, groupDetourInPdf ? 1 : 0, id]);
            const [updRows] = await dbTenant("SELECT * FROM `invoices` WHERE id = ? LIMIT 1", [id]);
            return NextResponse.json(updRows[0]);
        }

        // Adjustment update (existing behaviour) — this only intends to change
        // adjustmentAmount/adjustmentNote, so preserve the invoice's own VAT status/rate as of
        // when it was generated (matching PUT below), rather than recomputing from whatever
        // company_settings currently says — otherwise a later VAT-config change silently retags
        // an already-generated (possibly already-emailed) invoice's tax status/total.
        let { adjustmentAmount, adjustmentNote } = body;
        const enableVat = invoice.vatEnabled === 1;
        const vatPercentage = enableVat ? Number(invoice.vatPercentage || 0) : 0;

        if (adjustmentAmount === undefined) adjustmentAmount = Number(invoice.adjustmentAmount);
        if (adjustmentNote === undefined) adjustmentNote = invoice.adjustmentNote;

        const subtotal = Number(invoice.subtotal);
        // Same VAT-then-adjustment order as before, rounded to the stored 2dp; an adjustment
        // that drives the total negative is rejected.
        const patchTotals = computeInvoiceTotals({ lineTotals: [subtotal], vatEnabled: enableVat, vatPercentage, adjustmentAmount });
        const adjustmentError = validateInvoiceAdjustment(adjustmentAmount, patchTotals.grandTotal);
        if (adjustmentError) return NextResponse.json({ error: adjustmentError }, { status: 400 });
        const vatAmount = patchTotals.vatAmount;
        const grandTotal = patchTotals.grandTotal;

        await dbTenant(`
            UPDATE \`invoices\`
            SET vatEnabled = ?, vatPercentage = ?, vatAmount = ?, adjustmentAmount = ?, adjustmentNote = ?, grandTotal = ?, totalAmount = ?, updatedAt = NOW()
            WHERE id = ?
        `, [
            enableVat ? 1 : 0, vatPercentage, vatAmount, adjustmentAmount, adjustmentNote || null, grandTotal, grandTotal, id
        ]);

        await logActivity("INVOICE", id, "UPDATE", `Invoice ${invoice.invoiceNumber} updated.`);

        const [updRows] = await dbTenant("SELECT * FROM `invoices` WHERE id = ? LIMIT 1", [id]);
        return NextResponse.json(updRows[0]);
    }
    catch (error) {
        console.error("Failed to update invoice:", error);
        return NextResponse.json({ error: publicErrorMessage(error, "Failed to update invoice") }, { status: 500 });
    }
}

export async function PUT(request, { params }) {
    const { id: paramId } = await params;
    const session = await verifySession();
    const canEdit = session ? await verifySessionPermission(session, "Invoices", "Edit") : false;
    if (!session || !canEdit) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const id = parseInt(paramId);
    if (isNaN(id)) {
        return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
    }

    try {
        await ensureInvoiceColumns(request);
        const body = await request.json().catch(() => ({}));
        const {
            date, dueDate, notes,
            lpoNumber, lpoAttachmentPath, lpoAttachmentName,
            attachmentPath, attachmentName, isSignedTimesheet, signatureDate,
            adjustmentAmount, adjustmentNote,
            terms, showOperatorInPdf, groupDetourInPdf,
            items
        } = body;

        const [invoiceRows] = await dbTenant("SELECT * FROM `invoices` WHERE id = ? LIMIT 1", [id]);
        const invoice = invoiceRows?.[0];
        if (!invoice) {
            return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
        }
        const lockedMsg = invoiceLockedMessage(invoice, "edited");
        if (lockedMsg) return NextResponse.json({ error: lockedMsg }, { status: 409 });
        const attachErr = attachmentUrlError(attachmentPath, invoice.attachmentPath, "Attachment")
            || attachmentUrlError(lpoAttachmentPath, invoice.lpoAttachmentPath, "LPO attachment");
        if (attachErr) return NextResponse.json({ error: attachErr }, { status: 400 });

        // Multi-file attachments (each with its own signed-timesheet flag). When sent, they
        // replace the set and drive the legacy single-file columns.
        // The older single-file shape (attachmentPath...) is converted, so it writes through the
        // table too; a body with neither leaves the files untouched.
        const previousAttachments = await getInvoiceAttachments(invoice);
        const requestedAttachments = Array.isArray(body.attachments)
            ? body.attachments
            : legacyBodyToAttachments(body, previousAttachments);
        let attachmentList = null;
        if (requestedAttachments) {
            const { list, error: listErr } = normalizeAttachmentsInput(requestedAttachments, previousAttachments);
            if (listErr) return NextResponse.json({ error: listErr }, { status: 400 });
            attachmentList = list;
        }

        // Fetch company settings to verify VAT configuration
        const [settingsRows] = await dbTenant("SELECT enableVat, vatPercentage FROM `company_settings` LIMIT 1");
        const companySettings = settingsRows?.[0];
        // Keep invoice's own vatEnabled status or get it from company settings
        const enableVat = invoice.vatEnabled === 1;
        // Preserve a legitimately-zero invoice.vatPercentage (e.g. a zero-rated period) instead
        // of falling through to the company's current rate — "|| companySettings?.vatPercentage"
        // would otherwise treat 0 as missing and silently re-rate the invoice.
        const vatPercentage = Number(invoice.vatPercentage != null ? invoice.vatPercentage : (companySettings?.vatPercentage || 0));

        const updatedInvoice = await withTenantTransaction(async (tx) => {
            let subtotal = Number(invoice.subtotal);
            const lineTotals = [];

            if (items && Array.isArray(items)) {
                // Multipliers are frozen on the invoice's primary timesheet at generation time.
                let overtimeMultiplier = 1.5, holidayMultiplier = 2.0;
                if (invoice.timesheetId) {
                    const [tsm] = await tx.execute("SELECT overtimeMultiplier, holidayMultiplier FROM `timesheets` WHERE id = ? LIMIT 1", [invoice.timesheetId]);
                    if (tsm?.[0]) {
                        overtimeMultiplier = Number(tsm[0].overtimeMultiplier || 1.5);
                        holidayMultiplier = Number(tsm[0].holidayMultiplier || 2.0);
                    }
                }
                // Lines saved back exactly as stored (quantity/price/hours unchanged) keep their stored total:
                // re-multiplying the rounded unit price would drift the total on a no-op save.
                const [storedItems] = await tx.execute("SELECT * FROM `invoice_items` WHERE invoiceId = ? ORDER BY id ASC", [id]);
                const unchangedTotals = findUnchangedLineTotals(items, storedItems || [], 0.00005);

                // Delete existing items
                await tx.execute("DELETE FROM `invoice_items` WHERE invoiceId = ?", [id]);

                // Insert new/updated items
                subtotal = 0;
                for (const [itemIdx, item] of items.entries()) {
                    const qty = Number(item.quantity || 0);
                    const price = Number(item.unitPrice || 0);
                    const billedHours = item.billedHours != null ? Number(item.billedHours) : null;
                    // A VEHICLE item's displayed quantity is the real worked hours, but under
                    // Daily billing a short day still bills a full day's rent — billedHours
                    // (day-rate floor already applied) is what unitPrice must multiply against,
                    // or a short day silently under-bills on every edit/save.
                    // Same per-blockType formula as create (invoices/route.js), so an edit-save
                    // recalculates exactly the way the invoice was first saved.
                    const itemLabourMode = item.blockType === "LABOUR" ? (item.labourMode === "PERSON" ? "PERSON" : "QUANTITY") : null;
                    const total = roundMoney(unchangedTotals[itemIdx] ?? computeInvoiceItemTotal(
                        { ...item, quantity: qty, unitPrice: price, billedHours, labourMode: itemLabourMode },
                        { overtimeMultiplier, holidayMultiplier }
                    ));
                    lineTotals.push(total);

                    await tx.execute(`
                        INSERT INTO \`invoice_items\`
                        (invoiceId, description, quantity, unitPrice, total, regularHours, overtimeHours, holidayHours, billedHours, days, blockType, vehicleId, detourBlockId, labourMode)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    `, [
                        id,
                        item.description,
                        qty,
                        price,
                        total,
                        Number(item.regularHours || 0),
                        Number(item.overtimeHours || 0),
                        Number(item.holidayHours || 0),
                        billedHours,
                        Number(item.days || 0),
                        item.blockType || null,
                        item.vehicleId || null,
                        item.detourBlockId || null,
                        itemLabourMode,
                    ]);
                }
            }

            const adjInput = adjustmentAmount !== undefined ? adjustmentAmount : invoice.adjustmentAmount || 0;
            const putTotals = computeInvoiceTotals({ lineTotals: lineTotals.length > 0 || (items && Array.isArray(items)) ? lineTotals : [subtotal], vatEnabled: enableVat, vatPercentage, adjustmentAmount: adjInput });
            const adjustmentError = validateInvoiceAdjustment(adjInput, putTotals.grandTotal);
            // Thrown inside the transaction so the deleted/re-inserted items roll back.
            if (adjustmentError) throw new AppError(adjustmentError, 400);
            subtotal = putTotals.subtotal;
            const vatAmount = putTotals.vatAmount;
            const adjAmount = Number(adjInput);
            const grandTotal = putTotals.grandTotal;

            await tx.execute(`
                UPDATE \`invoices\` SET
                    date = ?,
                    dueDate = ?,
                    notes = ?,
                    subtotal = ?,
                    vatEnabled = ?,
                    vatPercentage = ?,
                    vatAmount = ?,
                    adjustmentAmount = ?,
                    adjustmentNote = ?,
                    grandTotal = ?,
                    totalAmount = ?,
                    lpoNumber = ?,
                    lpoAttachmentPath = ?,
                    lpoAttachmentName = ?,
                    attachmentPath = ?,
                    attachmentName = ?,
                    isSignedTimesheet = ?,
                    signatureDate = ?,
                    terms = ?,
                    showOperatorInPdf = ?,
                    groupDetourInPdf = ?,
                    updatedAt = NOW()
                WHERE id = ?
            `, [
                date ? new Date(date) : (invoice.date ? new Date(invoice.date) : null),
                dueDate ? new Date(dueDate) : null,
                notes !== undefined ? notes : invoice.notes,
                subtotal,
                enableVat ? 1 : 0,
                vatPercentage,
                vatAmount,
                adjAmount,
                adjustmentNote !== undefined ? adjustmentNote : invoice.adjustmentNote,
                grandTotal,
                grandTotal,
                lpoNumber !== undefined ? (lpoNumber || null) : (invoice.lpoNumber || null),
                lpoAttachmentPath !== undefined ? (lpoAttachmentPath || null) : (invoice.lpoAttachmentPath || null),
                lpoAttachmentName !== undefined ? (lpoAttachmentName || null) : (invoice.lpoAttachmentName || null),
                attachmentPath !== undefined ? (attachmentPath || null) : (invoice.attachmentPath || null),
                attachmentName !== undefined ? (attachmentName || null) : (invoice.attachmentName || null),
                isSignedTimesheet !== undefined ? (isSignedTimesheet ? 1 : 0) : (invoice.isSignedTimesheet ?? 0),
                signatureDate ? new Date(signatureDate) : (invoice.signatureDate ? new Date(invoice.signatureDate) : null),
                terms !== undefined ? terms : invoice.terms,
                showOperatorInPdf !== undefined ? (showOperatorInPdf ? 1 : 0) : (invoice.showOperatorInPdf ?? 0),
                groupDetourInPdf !== undefined ? (groupDetourInPdf ? 1 : 0) : (invoice.groupDetourInPdf ?? 0),
                id
            ]);

            if (attachmentList) {
                await replaceInvoiceAttachments((sql, p) => tx.execute(sql, p), id, attachmentList, {
                    previousAttachments,
                    keepSigned: {
                        isSignedTimesheet: isSignedTimesheet !== undefined ? isSignedTimesheet : invoice.isSignedTimesheet,
                        signatureDate: signatureDate !== undefined ? signatureDate : invoice.signatureDate,
                    },
                });
            }

            const [updatedRows] = await tx.execute("SELECT * FROM `invoices` WHERE id = ? LIMIT 1", [id]);
            return updatedRows[0];
        });

        const replacedUrls = [
            ...(attachmentList
                ? removedAttachmentPaths(previousAttachments, attachmentList)
                : [invoice.attachmentPath && invoice.attachmentPath !== updatedInvoice.attachmentPath ? invoice.attachmentPath : null]),
            invoice.lpoAttachmentPath && invoice.lpoAttachmentPath !== updatedInvoice.lpoAttachmentPath ? invoice.lpoAttachmentPath : null,
        ].filter(Boolean);
        if (replacedUrls.length > 0) {
            await deleteFilesByUrl(replacedUrls);
        }

        await logActivity("INVOICE", id, "UPDATE", `Invoice ${invoice.invoiceNumber} details and items updated.`);

        return NextResponse.json(updatedInvoice);
    }
    catch (error) {
        console.error("Failed to update invoice via PUT:", error);
        return NextResponse.json({ error: publicErrorMessage(error, "Failed to update invoice") }, { status: error instanceof AppError ? error.status : 500 });
    }
}

