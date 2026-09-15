import { NextResponse } from "next/server";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { dbTenant } from "@/app/lib/db";
import { sendMail } from "@/app/lib/email";
import { format } from "date-fns";
import { logActivity } from "@/app/lib/logger";
import { ensureInvoiceColumns } from "@/app/lib/invoice-schema";
import { fetchInvoiceItems } from "@/app/lib/invoice-helpers";

export async function POST(request, { params }) {
    const session = await verifySession();
    const canEdit = session ? await verifySessionPermission(session, "Invoices", "Edit") : false;
    if (!session || !canEdit) {
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }
    const id = parseInt((await params).id);
    try {
    await ensureInvoiceColumns(request);

    const [rows] = await dbTenant(`
        SELECT i.*, 
               c.companyName as customer_companyName, c.email as customer_email,
               c.address as customer_address, c.phone as customer_phone, c.phoneCountryCode as customer_phoneCountryCode,
               c.trn as customer_trn,
               p.name as project_name
        FROM \`invoices\` i
        LEFT JOIN \`customers\` c ON c.id = i.customerId
        LEFT JOIN \`projects\` p ON p.id = i.projectId
        WHERE i.id = ? LIMIT 1
    `, [id]);

    if (!rows || rows.length === 0)
        return NextResponse.json({ message: "Not found" }, { status: 404 });
    const invoice = rows[0];

    if (!invoice.customer_email)
        return NextResponse.json({ message: "Customer has no email" }, { status: 400 });

    const items = await fetchInvoiceItems(id);

    // Every linked timesheet (invoice_timesheets), falling back to the single legacy
    // i.timesheetId for an invoice created before this table existed.
    const [linkedTsRows] = await dbTenant(
        "SELECT timesheetId FROM `invoice_timesheets` WHERE invoiceId = ? ORDER BY id ASC",
        [id]
    );
    const timesheetIds = linkedTsRows.length > 0
        ? linkedTsRows.map((r) => r.timesheetId)
        : (invoice.timesheetId ? [invoice.timesheetId] : []);

    let hasDetourBlocks = false;
    let timesheetsForPdf = [];
    if (timesheetIds.length > 0) {
        const tsPlaceholders = timesheetIds.map(() => "?").join(",");
        const [detourCheck] = await dbTenant(`SELECT COUNT(*) as count FROM \`timesheet_lines\` WHERE timesheetId IN (${tsPlaceholders}) AND detourBlockId IS NOT NULL`, timesheetIds);
        hasDetourBlocks = detourCheck?.[0]?.count > 0;
        const [tsRowsForPdf] = await dbTenant(`SELECT id, timesheetCode, periodStart, periodEnd FROM \`timesheets\` WHERE id IN (${tsPlaceholders}) ORDER BY periodStart ASC`, timesheetIds);
        timesheetsForPdf = tsRowsForPdf || [];
    }

    invoice.items = items || [];
    invoice.hasDetourBlocks = hasDetourBlocks;
    // Every linked timesheet's code+period, for the PDF header to list.
    invoice.timesheets = timesheetsForPdf;
    invoice.customer = { 
        companyName: invoice.customer_companyName, 
        email: invoice.customer_email,
        address: invoice.customer_address || null,
        phone: invoice.customer_phone || null,
        phoneCountryCode: invoice.customer_phoneCountryCode || "+971",
        trn: invoice.customer_trn || null
    };
    invoice.project = { name: invoice.project_name };

    const [settingsRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
    const companySettings = settingsRows?.[0] || {};

    const [brandingRows] = await dbTenant("SELECT * FROM `branding_settings` LIMIT 1");
    const branding = brandingRows?.[0] || {};
    const appName = branding.appName || "Upturnist";

    const [notifRows] = await dbTenant("SELECT attachTimesheetWithInvoice FROM `notification_settings` LIMIT 1");
    const notif = notifRows?.[0] || {};

    const [senderRows] = await dbTenant("SELECT name, phone FROM `users` WHERE id = ? LIMIT 1", [session.userId]);
    const sender = senderRows?.[0] || {};

    const showOperator = !!invoice.showOperatorInPdf;
    const groupDetour = !!invoice.groupDetourInPdf;

    let invoiceBuffer = null;
    try {
        const { generateInvoicePDFBuffer } = await import("@/app/lib/pdfGenerator");
        invoiceBuffer = await generateInvoicePDFBuffer(invoice, companySettings, branding, { showOperator, groupDetour });
    } catch (e) {
        console.error("Failed to generate PDF for manual invoice email:", e);
    }

    const timesheetBuffers = []; // one per linked timesheet
    if (notif.attachTimesheetWithInvoice && timesheetIds.length > 0) {
        for (const tsId of timesheetIds) {
            try {
                const [tsRows] = await dbTenant(`
                    SELECT t.*, c.companyName as customer_companyName, p.name as project_name
                    FROM \`timesheets\` t
                    LEFT JOIN \`customers\` c ON c.id = t.customerId
                    LEFT JOIN \`projects\` p ON p.id = t.projectId
                    WHERE t.id = ? LIMIT 1
                `, [tsId]);

                if (tsRows && tsRows.length > 0) {
                    const fullTimesheet = tsRows[0];
                    const [lines] = await dbTenant(`
                        SELECT tl.*, v.regNo as vehicle_regNo, vm.name as vehicle_model_name, o.name as operator_name
                        FROM \`timesheet_lines\` tl
                        LEFT JOIN \`vehicles\` v ON v.id = tl.vehicleId
                        LEFT JOIN \`vehicle_models\` vm ON vm.id = v.modelId
                        LEFT JOIN \`operators\` o ON o.id = tl.operatorId
                        WHERE tl.timesheetId = ?
                    `, [tsId]);

                    const formattedLines = (lines || []).map(l => ({
                        ...l,
                        vehicle: { regNo: l.vehicle_regNo, model: { name: l.vehicle_model_name } },
                        operator: l.operatorId ? { name: l.operator_name } : null
                    }));

                    // A VEHICLE line and its paired OPERATOR line (same date + vehicleId)
                    // represent the same physical hours worked that day — count it once via
                    // the OPERATOR line and skip the paired VEHICLE line to avoid double counting.
                    const pairedVehicleDays = new Set(
                        formattedLines
                            .filter((l) => l.blockType === "OPERATOR" && l.vehicleId)
                            .map((l) => `${new Date(l.date).getTime()}-${l.vehicleId}`)
                    );
                    const { generateTimesheetPDFBuffer } = await import("@/app/lib/timesheet-pdf");
                    const tsBuffer = await generateTimesheetPDFBuffer({
                        ...fullTimesheet,
                        customer: { companyName: fullTimesheet.customer_companyName },
                        project: { name: fullTimesheet.project_name },
                        lines: formattedLines,
                        totalHours: formattedLines.reduce((sum, l) => {
                            if (l.blockType === "VEHICLE" && pairedVehicleDays.has(`${new Date(l.date).getTime()}-${l.vehicleId}`)) return sum;
                            return sum + Number(l.totalHours || 0);
                        }, 0),
                        totalVehicles: new Set(formattedLines.map((l) => l.vehicleId).filter(Boolean)).size,
                        totalOperators: new Set(formattedLines.map((l) => l.operatorId).filter(Boolean)).size,
                        companySettings,
                        branding,
                    });
                    timesheetBuffers.push({ code: fullTimesheet.timesheetCode, buffer: tsBuffer });
                }
            } catch (e) {
                console.error("Failed to append timesheet PDF to manual invoice email:", e);
            }
        }
    }

    const attachments = [];
    if (invoiceBuffer) {
        attachments.push({ filename: `${invoice.invoiceNumber}.pdf`, content: invoiceBuffer });
    }
    for (const { code, buffer } of timesheetBuffers) {
        attachments.push({ filename: `${code}.pdf`, content: buffer });
    }

    const appInitials = appName.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();

    const logoUrl = companySettings.pdfLogoUrl || branding.logoUrl || "";
    const baseUrl = process.env.APP_BASE_URL || request.nextUrl.origin;
    const absoluteLogoUrl = logoUrl && !/^https?:\/\//i.test(logoUrl) ? `${baseUrl}${logoUrl}` : logoUrl;
    const logoHtml = absoluteLogoUrl
        ? `<img src="${absoluteLogoUrl}" alt="${appName}" style="height:42px; width:auto; object-fit:contain;" />`
        : `<div style="display:flex; align-items:center; gap:10px;"><div style="width:42px; height:42px; border-radius:12px; background:#4f46e5; display:flex; align-items:center; justify-content:center; color:#fff; font-weight:700; font-size:16px;">${appInitials}</div><div style="font-size:18px; font-weight:700; color:#0f172a;">${appName}</div></div>`;

    await sendMail({
        to: invoice.customer.email,
        subject: `${appName}: Invoice ${invoice.invoiceNumber}`,
        template: "invoice.html",
        variables: {
            LOGO_HTML: logoHtml,
            CUSTOMER_NAME: invoice.customer.companyName || "Customer",
            SENDER_NAME: sender.name || "",
            COMPANY_NAME: companySettings.companyName || appName,
            SENDER_PHONE: sender.phone || "",
        },
        attachments: attachments.length > 0 ? attachments : undefined,
        fromEmail: session.email,
        fromName: sender.name || undefined,
    });
    await dbTenant("UPDATE `invoices` SET sentAt = NOW() WHERE id = ?", [id]);
    await logActivity("INVOICE", id, "SENT", `Invoice ${invoice.invoiceNumber} emailed to ${invoice.customer.email}`);
    return NextResponse.json({ message: "Invoice emailed successfully" });
    } catch (error) {
        console.error("Failed to send invoice email:", error);
        return NextResponse.json({ message: error.message || "Failed to send invoice" }, { status: 500 });
    }
}
