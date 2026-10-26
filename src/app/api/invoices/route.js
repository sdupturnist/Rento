import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { format } from "date-fns";
import { ensureInvoiceColumns, ensureInvoiceSettingsColumns, ensureInvoiceTimesheetsTable } from "@/app/lib/invoice-schema";
import { ensureTimesheetLineColumns } from "@/app/lib/timesheet-line-columns";
import { fetchInvoiceItems, computeInvoiceItemTotal, fetchAndAggregateTimesheetLines } from "@/app/lib/invoice-helpers";
import { computeInvoiceTotals, validateInvoiceAdjustment, findZeroBillingLines, timesheetMultipliersDiffer, timesheetBillingBasisDiffers, findUnchangedLineTotals, resolveBillingFullDayHours, resolveBillingMonthlyBasis } from "@/app/lib/invoice-totals";
import { getPublicBaseUrl } from "@/app/lib/public-url";
import { isFlagOff } from "@/app/lib/db-flags";
import { AppError, publicErrorMessage } from "@/app/lib/errors";
import { buildEmailLogoHtml } from "@/app/lib/email-html";
import { escapeLike } from "@/app/lib/sql-like";
import { attachmentUrlError } from "@/app/lib/upload-url";

export async function GET(request) {
    const session = await verifySession();
    const canView = session ? await verifySessionPermission(session, "Invoices", "View") : false;
    if (!session || !canView) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    try {
        await ensureInvoiceColumns(request);
        await ensureInvoiceTimesheetsTable();

        const { searchParams } = new URL(request.url);
        const page = parseInt(searchParams.get("page") || "0");
        const perPage = Math.min(Math.max(parseInt(searchParams.get("perPage") || "25") || 25, 1), 100);
        const search = (searchParams.get("search") || "").trim();

        const joins = `
            FROM \`invoices\` i
            LEFT JOIN \`customers\` c ON i.customerId = c.id
            LEFT JOIN \`projects\` p ON i.projectId = p.id
            LEFT JOIN \`timesheets\` t ON i.timesheetId = t.id
        `;
        const selectCols = `i.*,
                   c.companyName as customer_companyName,
                   c.email as customer_email,
                   c.address as customer_address,
                   c.phone as customer_phone,
                   c.phoneCountryCode as customer_phoneCountryCode,
                   c.trn as customer_trn,
                   p.name as project_name,
                   t.timesheetCode as timesheet_timesheetCode`;

        const whereClauses = [];
        const whereParams = [];
        if (search) {
            whereClauses.push("(i.invoiceNumber LIKE ? OR c.companyName LIKE ? OR p.name LIKE ?)");
            const s = `%${escapeLike(search)}%`;
            whereParams.push(s, s, s);
        }
        const whereStr = whereClauses.length ? "WHERE " + whereClauses.join(" AND ") : "";

        let total = null;
        let limitStr = "";
        if (page > 0) {
            const [[countRow]] = await dbTenant(`SELECT COUNT(*) as total ${joins} ${whereStr}`, whereParams);
            total = Number(countRow.total);
            const offset = (page - 1) * perPage;
            limitStr = ` LIMIT ${perPage} OFFSET ${offset}`;
        }

        const [invoices] = await dbTenant(
            `SELECT ${selectCols} ${joins} ${whereStr} ORDER BY i.createdAt DESC, i.id DESC${limitStr}`,
            whereParams
        );

        // Every linked timesheet (not just the primary one on i.timesheetId) — one batched
        // query for the whole page rather than N+1 per invoice.
        const timesheetsByInvoiceId = {};
        if (invoices.length > 0) {
            const invoiceIds = invoices.map((i) => i.id);
            const idPlaceholders = invoiceIds.map(() => "?").join(",");
            const [linkRows] = await dbTenant(`
                SELECT it.invoiceId, t.id, t.timesheetCode, t.periodStart, t.periodEnd
                FROM \`invoice_timesheets\` it
                JOIN \`timesheets\` t ON t.id = it.timesheetId
                WHERE it.invoiceId IN (${idPlaceholders})
                ORDER BY t.periodStart ASC
            `, invoiceIds);
            for (const row of linkRows || []) {
                if (!timesheetsByInvoiceId[row.invoiceId]) timesheetsByInvoiceId[row.invoiceId] = [];
                timesheetsByInvoiceId[row.invoiceId].push({ id: row.id, timesheetCode: row.timesheetCode, periodStart: row.periodStart, periodEnd: row.periodEnd });
            }
        }

        // Format for frontend
        const formatted = invoices.map(i => ({
            ...i,
            customer: i.customer_companyName ? {
                companyName: i.customer_companyName,
                email: i.customer_email,
                address: i.customer_address,
                phone: i.customer_phone,
                phoneCountryCode: i.customer_phoneCountryCode,
                trn: i.customer_trn
            } : null,
            project: i.project_name ? { name: i.project_name } : null,
            // i.timesheetId is already the invoice row's own FK column (from i.*) — the join
            // above only adds the human-readable code, so both are available here without an
            // extra column alias. Kept for every existing reader of the singular shape.
            timesheet: i.timesheet_timesheetCode ? { id: i.timesheetId, timesheetCode: i.timesheet_timesheetCode } : null,
            // Full set (1 or more) — falls back to the singular `timesheet` above for any
            // invoice created before invoice_timesheets existed (never backfilled retroactively,
            // so old rows just show their one known timesheet here too).
            timesheets: timesheetsByInvoiceId[i.id] || (i.timesheet_timesheetCode ? [{ id: i.timesheetId, timesheetCode: i.timesheet_timesheetCode, periodStart: i.periodStart, periodEnd: i.periodEnd }] : []),
        }));

        if (page > 0) {
            return NextResponse.json({ data: formatted, total, page, perPage });
        }
        return NextResponse.json(formatted);
    }
    catch (error) {
        console.error("Failed to fetch invoices:", error);
        return NextResponse.json({ error: "Failed to fetch invoices" }, { status: 500 });
    }
}

export async function POST(request) {
    const session = await verifySession();
    // Creating needs "Add" (what the New page gates on) or "Edit" (the original requirement, kept).
    const canEdit = session ? ((await verifySessionPermission(session, "Invoices", "Add")) || (await verifySessionPermission(session, "Invoices", "Edit"))) : false;
    if (!session || !canEdit) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        await ensureInvoiceColumns(request);
        await ensureInvoiceTimesheetsTable();
        const body = await request.json();
        const {
            timesheetId, timesheetIds, date, dueDate, reference, notes, applyVat,
            lpoNumber, lpoAttachmentPath, lpoAttachmentName,
            adjustmentAmount, adjustmentNote,
            attachmentPath, attachmentName, isSignedTimesheet, signatureDate,
            terms, showOperatorInPdf, groupDetourInPdf
        } = body;

        {
            const attachErr = attachmentUrlError(attachmentPath, null, "Attachment")
                || attachmentUrlError(lpoAttachmentPath, null, "LPO attachment");
            if (attachErr) return NextResponse.json({ error: attachErr }, { status: 400 });
        }

        // Accepts either the new `timesheetIds` array (multi-timesheet invoice — same
        // customer+project, several approved timesheets combined into one invoice) or the
        // legacy singular `timesheetId`, wrapped into a one-element array so every check below
        // is written once, for N>=1.
        const ids = Array.isArray(timesheetIds) && timesheetIds.length > 0
            ? [...new Set(timesheetIds.map(Number))]
            : (timesheetId ? [Number(timesheetId)] : []);

        if (ids.length === 0) return NextResponse.json({ error: "At least one timesheetId is required" }, { status: 400 });
        if (!date || isNaN(new Date(date).getTime())) return NextResponse.json({ error: "Valid invoice date is required" }, { status: 400 });
        if (dueDate && isNaN(new Date(dueDate).getTime())) return NextResponse.json({ error: "Valid due date is required" }, { status: 400 });

        await ensureInvoiceSettingsColumns();
        const [invSettingsRows] = await dbTenant("SELECT defaultShowOperatorInPdf, defaultGroupDetourInPdf FROM `invoice_settings` LIMIT 1");
        const invSettingsDefaults = invSettingsRows?.[0];
        const resolvedShowOperatorInPdf = showOperatorInPdf !== undefined ? showOperatorInPdf : !!invSettingsDefaults?.defaultShowOperatorInPdf;
        const resolvedGroupDetourInPdf = groupDetourInPdf !== undefined ? groupDetourInPdf : !!invSettingsDefaults?.defaultGroupDetourInPdf;

        // 1. Fetch every selected timesheet with relations
        const placeholders = ids.map(() => "?").join(",");
        const [timesheetRows] = await dbTenant(`
            SELECT t.*, c.companyName as customer_companyName, p.name as project_name, p.fullDayHours as project_fullDayHours
            FROM \`timesheets\` t
            LEFT JOIN \`customers\` c ON t.customerId = c.id
            LEFT JOIN \`projects\` p ON t.projectId = p.id
            WHERE t.id IN (${placeholders})
        `, ids);

        if (timesheetRows.length !== ids.length) {
            return NextResponse.json({ error: "One or more timesheets were not found" }, { status: 404 });
        }
        // Preserve the caller's own ordering (the first id is the "primary" timesheet — its
        // lpoNumber/attachment/multiplier settings carry over onto the invoice) rather than
        // whatever order MySQL's IN(...) happens to return.
        const byId = new Map(timesheetRows.map((t) => [t.id, t]));
        const timesheets = ids.map((id) => byId.get(id));
        const timesheet = timesheets[0]; // primary — same shape existing code already expects

        if (timesheets.some((t) => t.isInternal)) {
            return NextResponse.json({ error: "Internal timesheets cannot be invoiced." }, { status: 400 });
        }
        if (timesheets.some((t) => t.status === "INVOICED")) {
            return NextResponse.json({ error: "One or more selected timesheets is already invoiced" }, { status: 400 });
        }
        if (timesheets.some((t) => !t.approvedAt)) {
            return NextResponse.json({ error: "All selected timesheets must be approved to be invoiced" }, { status: 400 });
        }
        // Combining timesheets from different customers/projects into one invoice isn't
        // supported — the UI only ever offers timesheets already scoped to one customer+project
        // (Customer → Project → Timesheet cascade), so this only fires on a direct/malformed API
        // call, not through normal use.
        if (timesheets.some((t) => t.customerId !== timesheet.customerId || t.projectId !== timesheet.projectId)) {
            return NextResponse.json({ error: "All selected timesheets must belong to the same customer and project" }, { status: 400 });
        }
        // A combined invoice prices every line with the primary timesheet's overtime/holiday
        // multipliers; mixing timesheets frozen with different multipliers would silently
        // re-price the others, so ask for separate invoices instead.
        if (timesheetMultipliersDiffer(timesheets)) {
            return NextResponse.json({ error: "The selected timesheets use different overtime/holiday multipliers and cannot be combined into one invoice. Create separate invoices." }, { status: 400 });
        }

        // A combined invoice prices every line with the primary timesheet's frozen billing basis.
        if (timesheetBillingBasisDiffers(timesheets)) {
            return NextResponse.json({ error: "The selected timesheets were generated with different full-day hours or monthly-rate basis and cannot be combined into one invoice. Create separate invoices." }, { status: 400 });
        }

        // Fetch Company Settings (SELECT * so a database that has not yet got monthlyRateBasis still works)
        const [settingsRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
        const companySettings = settingsRows[0];
        // The timesheet's own frozen full-day hours and monthly-rate basis (so unitPrice x qty keeps
        // matching its amounts after settings change); legacy timesheets fall back to the live values.
        const fullDayHours = resolveBillingFullDayHours(timesheet, companySettings?.fullDayHours);
        const monthlyRateBasis = resolveBillingMonthlyBasis(timesheet, companySettings?.monthlyRateBasis);

        let invoiceItemsData = [];
        let totalInvoiceAmount = 0;
        // Every selected timesheet shares the same project (checked above), so its multiplier
        // settings should already agree — using the primary (first) timesheet's is enough.
        const overtimeMultiplier = Number(timesheet.overtimeMultiplier || 1.5);
        const holidayMultiplier = Number(timesheet.holidayMultiplier || 2.0);

        if (body.items && Array.isArray(body.items) && body.items.length > 0) {
            // A line posted exactly as previewed keeps the previewed total (sum of the timesheet's own daily
            // amounts) instead of being re-multiplied from the rounded unit price; edited/new lines are recomputed.
            await ensureTimesheetLineColumns();
            const previewed = (await fetchAndAggregateTimesheetLines(ids, { fullDayHours, overtimeMultiplier, holidayMultiplier, monthlyRateBasis }))?.invoiceItemsData || [];
            const unchangedTotals = findUnchangedLineTotals(body.items, previewed, 0.0001);
            for (const [itemIdx, item] of body.items.entries()) {
                const qty = Number(item.quantity || 0);
                const price = Number(item.unitPrice || 0);
                const billedHoursRaw = item.billedHours != null ? Number(item.billedHours) : null;
                const billedHours = (billedHoursRaw != null && Number.isFinite(billedHoursRaw) && billedHoursRaw >= 0)
                    ? billedHoursRaw
                    : null;
                // Recomputed server-side per blockType (BUNDLE=days*price, MATERIAL/LABOUR=
                // qty*days*price, OPERATOR=reg/OT/holiday-weighted, VEHICLE=billedHours*price)
                // — a blind quantity*price here silently dropped the days factor for BUNDLE/
                // MATERIAL/LABOUR and the OT/holiday multipliers for OPERATOR, since only
                // VEHICLE's day-rate-floor case was ever special-cased.
                const total = unchangedTotals[itemIdx] ?? computeInvoiceItemTotal(
                    { ...item, quantity: qty, unitPrice: price, billedHours },
                    { overtimeMultiplier, holidayMultiplier }
                );
                invoiceItemsData.push({
                    description: item.description,
                    blockType: item.blockType || null,
                    labourMode: item.blockType === "LABOUR" ? (item.labourMode === "PERSON" ? "PERSON" : "QUANTITY") : null,
                    vehicleId: item.vehicleId || null,
                    detourBlockId: item.detourBlockId || null,
                    quantity: qty,
                    unitPrice: price,
                    total: total,
                    regularHours: Number(item.regularHours || 0),
                    overtimeHours: Number(item.overtimeHours || 0),
                    holidayHours: Number(item.holidayHours || 0),
                    billedHours,
                    days: Number(item.days || 0),
                });
                totalInvoiceAmount += total;
            }
        } else {
            await ensureTimesheetLineColumns();
            // Aggregates timesheet_lines from ALL selected timesheets in one pass — grouping is
            // per-resource(+rate), never per-timesheet, so this naturally combines multiple
            // periods for the same vehicle/operator into one correctly-priced line. See
            // fetchAndAggregateTimesheetLines's own doc comment for why this is safe.
            const aggregated = await fetchAndAggregateTimesheetLines(ids, { fullDayHours, overtimeMultiplier, holidayMultiplier, monthlyRateBasis });
            invoiceItemsData = aggregated.invoiceItemsData;
            totalInvoiceAmount = aggregated.totalInvoiceAmount;
        }

        // 3. VAT logic
        const useVat = applyVat === undefined ? !!companySettings?.enableVat : Boolean(applyVat && companySettings?.enableVat);
        const vatPercentage = useVat ? (Number(companySettings?.vatPercentage) || 0) : 0;
        // Money maths in one place: lines rounded to the 2dp they are stored at, subtotal = sum of
        // those lines, VAT rounded, adjustment added after VAT (unchanged order). Rejects an
        // adjustment that makes the total negative.
        const totals = computeInvoiceTotals({ lineTotals: invoiceItemsData.map((it) => it.total), vatEnabled: useVat, vatPercentage, adjustmentAmount });
        invoiceItemsData.forEach((it, idx) => { it.total = totals.lines[idx]; });
        const adjustmentError = validateInvoiceAdjustment(adjustmentAmount, totals.grandTotal);
        if (adjustmentError) return NextResponse.json({ error: adjustmentError }, { status: 400 });
        const warnings = findZeroBillingLines(invoiceItemsData);
        const subtotal = totals.subtotal;
        const vatAmount = totals.vatAmount;
        const grandTotal = totals.grandTotal;

        // Invoice period spans every selected timesheet's own period.
        const periodStart = timesheets.reduce((min, t) => (new Date(t.periodStart) < new Date(min) ? t.periodStart : min), timesheet.periodStart);
        const periodEnd = timesheets.reduce((max, t) => (new Date(t.periodEnd) > new Date(max) ? t.periodEnd : max), timesheet.periodEnd);

        const { withTenantTransaction } = await import("@/app/lib/db");
        const invoiceId = await withTenantTransaction(async (tx) => {
            // Re-check status inside transaction, locking every selected timesheet row so two
            // concurrent invoice-create requests can't both grab the same timesheet.
            const [fresh] = await tx.execute(`SELECT id, status FROM \`timesheets\` WHERE id IN (${placeholders}) FOR UPDATE`, ids);
            if (fresh.length !== ids.length || fresh.some((t) => t.status === "INVOICED")) {
                throw new AppError("One or more selected timesheets is already invoiced", 409);
            }

            const [invSettings] = await tx.execute("SELECT * FROM `invoice_settings` LIMIT 1");
            const { reserveSequentialCode } = await import("@/app/lib/sequential-code");
            const { code: invoiceNumber } = await reserveSequentialCode(tx, {
                tableName: "invoice_settings",
                createSql: "INSERT INTO `invoice_settings` (codePrefix, startingNumber, numberPadding, updatedAt) VALUES (?, ?, ?, NOW())",
                createParams: ["INV", 1, 5],
                prefixField: "codePrefix", numberField: "startingNumber", paddingField: "numberPadding", separator: "-",
                entityTableName: "invoices",
                entityCodeField: "invoiceNumber",
            });

            const [invResult] = await tx.execute(`
                INSERT INTO \`invoices\`
                (invoiceNumber, date, dueDate, reference, notes, customerId, projectId, timesheetId,
                 subtotal, vatEnabled, vatPercentage, vatAmount, grandTotal, totalAmount,
                 periodStart, periodEnd, status,
                 lpoNumber, lpoAttachmentPath, lpoAttachmentName,
                 adjustmentAmount, adjustmentNote,
                 attachmentPath, attachmentName, isSignedTimesheet, signatureDate,
                 terms, showOperatorInPdf, groupDetourInPdf, createdAt, updatedAt)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
            `, [
                invoiceNumber, new Date(date), dueDate ? new Date(dueDate) : null, reference || null, notes || null,
                // timesheetId keeps pointing at the primary (first) timesheet — every reader of
                // this column (reports, old code, this table's own UNIQUE constraint) keeps
                // working unchanged; the full set lives in invoice_timesheets below.
                timesheet.customerId, timesheet.projectId, timesheet.id,
                subtotal, useVat ? 1 : 0, vatPercentage, vatAmount, grandTotal, grandTotal,
                periodStart, periodEnd, "GENERATED",
                lpoNumber !== undefined ? (lpoNumber || null) : (timesheet.lpoNumber || null),
                lpoAttachmentPath !== undefined ? (lpoAttachmentPath || null) : (timesheet.lpoAttachmentPath || null),
                lpoAttachmentName !== undefined ? (lpoAttachmentName || null) : (timesheet.lpoAttachmentName || null),
                Number(adjustmentAmount || 0), adjustmentNote || null,
                attachmentPath !== undefined ? (attachmentPath || null) : (timesheet.attachmentPath || null),
                attachmentName !== undefined ? (attachmentName || null) : (timesheet.attachmentName || null),
                isSignedTimesheet !== undefined ? (isSignedTimesheet ? 1 : 0) : (timesheet.isSignedTimesheet ? 1 : 0),
                signatureDate !== undefined ? (signatureDate ? new Date(signatureDate) : null) : (timesheet.signatureDate || null),
                terms || null, resolvedShowOperatorInPdf ? 1 : 0, resolvedGroupDetourInPdf ? 1 : 0,
            ]);

            const newInvoiceId = invResult.insertId;

            for (const id of ids) {
                await tx.execute(
                    "INSERT INTO `invoice_timesheets` (invoiceId, timesheetId, createdAt) VALUES (?, ?, NOW())",
                    [newInvoiceId, id]
                );
            }

            for (const item of invoiceItemsData) {
                await tx.execute(`
                    INSERT INTO \`invoice_items\`
                    (invoiceId, description, quantity, unitPrice, total, regularHours, overtimeHours, holidayHours, billedHours, days, blockType, vehicleId, detourBlockId, labourMode)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [newInvoiceId, item.description, item.quantity, item.unitPrice, item.total, item.regularHours, item.overtimeHours, item.holidayHours, item.billedHours ?? null, item.days || 0, item.blockType || null, item.vehicleId || null, item.detourBlockId || null, item.blockType === "LABOUR" ? (item.labourMode === "PERSON" ? "PERSON" : "QUANTITY") : null]);
            }

            if (!isFlagOff(invSettings[0]?.lockTimesheetOnCreate)) {
                await tx.execute(`UPDATE \`timesheets\` SET status = 'INVOICED', updatedAt = NOW() WHERE id IN (${placeholders})`, ids);
            }

            return newInvoiceId;
        });

        const timesheetCodes = timesheets.map((t) => t.timesheetCode).join(", ");
        await logActivity("INVOICE", invoiceId, "CREATE", `Invoice created for timesheet${ids.length > 1 ? "s" : ""} ${timesheetCodes}`);
        const baseUrl = getPublicBaseUrl(request);
        sendInvoiceNotification(invoiceId, session, baseUrl).catch(err => console.error("Notification failed:", err));

        return NextResponse.json({ success: true, invoiceId, warnings });
    }
    catch (error) {
        if (error?.code === "ER_DUP_ENTRY" || error?.errno === 1062) {
            // invoice_timesheets/invoices UNIQUE(timesheetId): a racing second submit of the same timesheet(s).
            const numberClash = String(error?.sqlMessage || error?.message || "").includes("invoiceNumber");
            return NextResponse.json({ error: numberClash
                ? "That invoice number was just taken by another invoice. Please try again."
                : "One or more selected timesheets is already invoiced (or this invoice was just created). Reload and check the invoice list." }, { status: 409 });
        }
        console.error("Failed to create invoice:", error);
        return NextResponse.json({ error: publicErrorMessage(error, "Failed to create invoice") }, { status: error instanceof AppError ? error.status : 500 });
    }
}

async function sendInvoiceNotification(invoiceId, actingUser, baseUrl) {
    const [notifRows] = await dbTenant("SELECT * FROM `notification_settings` LIMIT 1");
    const notif = notifRows[0];
    if (!notif?.sendInvoiceToCustomer) return;

    const [invRows] = await dbTenant(`
        SELECT i.*,
               c.email as customerEmail, c.companyName as customerName,
               c.address as customerAddress, c.phone as customerPhone, c.phoneCountryCode as customerPhoneCountryCode,
               c.trn as customerTrn,
               p.name as projectName, t.timesheetCode
        FROM \`invoices\` i
        JOIN \`customers\` c ON i.customerId = c.id
        LEFT JOIN \`projects\` p ON i.projectId = p.id
        LEFT JOIN \`timesheets\` t ON i.timesheetId = t.id
        WHERE i.id = ?
    `, [invoiceId]);
    const invoice = invRows[0];
    if (!invoice?.customerEmail) return;

    // Every linked timesheet (invoice_timesheets), falling back to the single legacy
    // i.timesheetId for an invoice created before this table existed.
    const [linkedTsRows] = await dbTenant(
        "SELECT timesheetId FROM `invoice_timesheets` WHERE invoiceId = ? ORDER BY id ASC",
        [invoiceId]
    );
    const timesheetIds = linkedTsRows.length > 0
        ? linkedTsRows.map((r) => r.timesheetId)
        : (invoice.timesheetId ? [invoice.timesheetId] : []);

    const [brandingRows] = await dbTenant("SELECT * FROM `branding_settings` LIMIT 1");
    const appName = brandingRows[0]?.appName || "RentO";
    const appInitials = appName.split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase();
    const [compRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
    const companySettings = compRows[0] || {};

    let attachments = [];
    try {
        const { generateInvoicePDFBuffer } = await import("@/app/lib/pdfGenerator");
        const itemRows = await fetchInvoiceItems(invoiceId);
        let hasDetourBlocks = false;
        let timesheetsForPdf = [];
        if (timesheetIds.length > 0) {
            const tsPlaceholders = timesheetIds.map(() => "?").join(",");
            const [detourCheck] = await dbTenant(`SELECT COUNT(*) as count FROM \`timesheet_lines\` WHERE timesheetId IN (${tsPlaceholders}) AND detourBlockId IS NOT NULL`, timesheetIds);
            hasDetourBlocks = detourCheck?.[0]?.count > 0;
            const [tsRowsForPdf] = await dbTenant(`SELECT id, timesheetCode, periodStart, periodEnd FROM \`timesheets\` WHERE id IN (${tsPlaceholders}) ORDER BY periodStart ASC`, timesheetIds);
            timesheetsForPdf = tsRowsForPdf || [];
        }

        const fullInvoice = {
            ...invoice,
            items: itemRows,
            hasDetourBlocks,
            // Every linked timesheet's code+period, for the PDF header to list — see
            // pdfGenerator.js's "Timesheets:" section.
            timesheets: timesheetsForPdf,
            customer: {
                companyName: invoice.customerName,
                email: invoice.customerEmail,
                address: invoice.customerAddress || null,
                phone: invoice.customerPhone || null,
                phoneCountryCode: invoice.customerPhoneCountryCode || "+971",
                trn: invoice.customerTrn || null
            },
            project: { name: invoice.projectName }
        };
        const invoiceBuffer = await generateInvoicePDFBuffer(fullInvoice, compRows[0], brandingRows[0], { showOperator: !!invoice.showOperatorInPdf, groupDetour: !!invoice.groupDetourInPdf });
        attachments.push({ filename: `${invoice.invoiceNumber}.pdf`, content: invoiceBuffer });

        if (notif.attachTimesheetWithInvoice && timesheetIds.length > 0) {
            const { generateTimesheetPDFBuffer } = await import("@/app/lib/timesheet-pdf");
            // One PDF per linked timesheet — each timesheet is still its own approved,
            // independently-generated document; combining a multi-timesheet invoice doesn't
            // merge their PDFs into one.
            for (const tsId of timesheetIds) {
                const [tsRows] = await dbTenant(`
                    SELECT t.*, c.companyName as customer_companyName, p.name as project_name
                    FROM \`timesheets\` t
                    LEFT JOIN \`customers\` c ON t.customerId = c.id
                    LEFT JOIN \`projects\` p ON t.projectId = p.id
                    WHERE t.id = ?
                `, [tsId]);
                const [lineRows] = await dbTenant(`
                    SELECT l.*, v.vehicleCode, m.name as modelName, o.name as operatorName,
                           mat.name as materialName, lab.labourType as labourTypeName
                    FROM \`timesheet_lines\` l
                    LEFT JOIN \`vehicles\` v ON l.vehicleId = v.id
                    LEFT JOIN \`vehicle_models\` m ON v.modelId = m.id
                    LEFT JOIN \`operators\` o ON l.operatorId = o.id
                    LEFT JOIN \`materials\` mat ON mat.id = l.materialId
                    LEFT JOIN \`labours\` lab ON lab.id = l.labourTypeId
                    WHERE l.timesheetId = ?
                `, [tsId]);

                // A VEHICLE line and its paired OPERATOR line (same date + vehicleId) represent
                // the same physical hours worked that day — count it once via the OPERATOR line
                // and skip the paired VEHICLE line to avoid double counting.
                const pairedVehicleDays = new Set(
                    lineRows
                        .filter((l) => l.blockType === "OPERATOR" && l.vehicleId)
                        .map((l) => `${new Date(l.date).getTime()}-${l.vehicleId}`)
                );
                const tsBuffer = await generateTimesheetPDFBuffer({
                    ...tsRows[0],
                    customer: { companyName: tsRows[0].customer_companyName },
                    project: { name: tsRows[0].project_name },
                    lines: lineRows.map(l => ({
                        ...l,
                        vehicle: l.vehicleId ? { vehicleCode: l.vehicleCode, model: { name: l.modelName } } : null,
                        operator: l.operatorId ? { name: l.operatorName } : null,
                        material: l.materialId ? { name: l.materialName } : null,
                        labour: l.labourTypeId ? { labourType: l.labourTypeName } : null,
                    })),
                    totalHours: lineRows.reduce((s, l) => {
                        if (l.blockType === "VEHICLE" && pairedVehicleDays.has(`${new Date(l.date).getTime()}-${l.vehicleId}`)) return s;
                        return s + Number(l.totalHours || 0);
                    }, 0),
                    totalVehicles: new Set(lineRows.filter(l => l.vehicleId).map(l => l.vehicleId)).size,
                    totalOperators: new Set(lineRows.filter(l => l.operatorId).map(l => l.operatorId)).size,
                    companySettings: compRows[0],
                    branding: brandingRows[0]
                });
                attachments.push({ filename: `${tsRows[0].timesheetCode}.pdf`, content: tsBuffer });
            }
        }
    } catch (e) {
        console.error("PDF attachment failed:", e);
    }
    // Without the invoice PDF there is nothing meaningful to send: skip the (best-effort) e-mail
    // rather than mailing the customer an invoice notice with no invoice attached.
    if (!attachments.some((a) => a.filename === `${invoice.invoiceNumber}.pdf`)) {
        console.error(`Invoice ${invoice.invoiceNumber}: PDF missing, automatic customer e-mail NOT sent.`);
        return;
    }

    const [senderRows] = await dbTenant("SELECT name, phone FROM `users` WHERE id = ? LIMIT 1", [actingUser?.userId]);
    const sender = senderRows?.[0] || {};
    const logoUrl = companySettings.pdfLogoUrl || brandingRows[0]?.logoUrl || "";
    const absoluteLogoUrl = !logoUrl ? "" : /^https?:\/\//i.test(logoUrl) ? logoUrl : (baseUrl ? `${baseUrl}${logoUrl.startsWith("/") ? "" : "/"}${logoUrl}` : "");
    const logoHtml = buildEmailLogoHtml({ absoluteLogoUrl, appName, appInitials });

    const { sendMail } = await import("@/app/lib/email");
    await sendMail({
        to: invoice.customerEmail,
        subject: `${appName}: Invoice ${invoice.invoiceNumber}`,
        template: "invoice.html",
        variables: {
            LOGO_HTML: logoHtml,
            CUSTOMER_NAME: invoice.customerName || "Customer",
            SENDER_NAME: sender.name || "",
            COMPANY_NAME: companySettings.companyName || appName,
            SENDER_PHONE: sender.phone || "",
        },
        attachments: attachments.length > 0 ? attachments : undefined,
        fromEmail: actingUser?.email,
        fromName: sender.name || undefined,
    });
}

