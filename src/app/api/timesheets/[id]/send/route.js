import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { sendMail } from "@/app/lib/email";
import { generateTimesheetPDFBuffer } from "@/app/lib/timesheet-pdf";
import { logActivity } from "@/app/lib/logger";
import { fetchTimesheetLines } from "@/app/lib/timesheet-helpers";

export async function POST(request, props) {
    const params = await props.params;
    const id = parseInt(params.id);
    const session = await verifySession();
    const canView = session ? await verifySessionPermission(session, "Timesheet", "View") : false;
    if (!session || !canView) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

    try {
        const [tsRows] = await dbTenant(`
            SELECT t.*, c.companyName, c.email as customerEmail, p.name as projectName
            FROM \`timesheets\` t
            LEFT JOIN \`customers\` c ON c.id = t.customerId
            LEFT JOIN \`projects\` p ON p.id = t.projectId
            WHERE t.id = ?
        `, [id]);
        const timesheet = tsRows?.[0];
        if (!timesheet) return NextResponse.json({ message: "Not found" }, { status: 404 });
        if (timesheet.isInternal) return NextResponse.json({ message: "Cannot send internal timesheet to customer" }, { status: 400 });
        if (!timesheet.customerEmail) return NextResponse.json({ message: "Customer has no email" }, { status: 400 });

        timesheet.lines = await fetchTimesheetLines(id);

        const [brandRows] = await dbTenant("SELECT * FROM `branding_settings` LIMIT 1");
        const branding = brandRows?.[0] || {};
        const appName = branding.appName || "Upturnist";

        const [compRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
        const companySettings = compRows?.[0] || {};

        const [senderRows] = await dbTenant("SELECT name, phone FROM `users` WHERE id = ? LIMIT 1", [session.userId]);
        const sender = senderRows?.[0] || {};

        // A VEHICLE line and its paired OPERATOR line (same date + vehicleId) represent
        // the same physical hours worked that day — count it once via the OPERATOR line
        // and skip the paired VEHICLE line to avoid double counting.
        const pairedVehicleDays = new Set(
            timesheet.lines
                .filter((l) => l.blockType === "OPERATOR" && l.vehicleId)
                .map((l) => `${new Date(l.date).getTime()}-${l.vehicleId}-${l.assignmentBlockId ?? ""}`)
        );
        const buffer = await generateTimesheetPDFBuffer({
            ...timesheet,
            totalHours: timesheet.lines.reduce((sum, l) => {
                if (l.blockType === "VEHICLE" && pairedVehicleDays.has(`${new Date(l.date).getTime()}-${l.vehicleId}-${l.assignmentBlockId ?? ""}`)) return sum;
                return sum + Number(l.totalHours || 0);
            }, 0),
            totalVehicles: new Set(timesheet.lines.map(l => l.vehicleId).filter(Boolean)).size,
            totalOperators: new Set(timesheet.lines.map(l => l.operatorId).filter(Boolean)).size,
            companySettings,
            branding,
        });

        const appInitials = appName.split(" ").map(w => w[0]).join("").slice(0, 2).toUpperCase();
        const logoUrl = companySettings.pdfLogoUrl || branding.logoUrl || "";
        const baseUrl = process.env.APP_BASE_URL || request.nextUrl.origin;
        const absoluteLogoUrl = logoUrl && !/^https?:\/\//i.test(logoUrl) ? `${baseUrl}${logoUrl}` : logoUrl;
        const logoHtml = absoluteLogoUrl
            ? `<img src="${absoluteLogoUrl}" alt="${appName}" style="height:42px; width:auto; object-fit:contain;" />`
            : `<div style="display:flex; align-items:center; gap:10px;"><div style="width:42px; height:42px; border-radius:12px; background:#4f46e5; display:flex; align-items:center; justify-content:center; color:#fff; font-weight:700; font-size:16px;">${appInitials}</div><div style="font-size:18px; font-weight:700; color:#0f172a;">${appName}</div></div>`;

        await sendMail({
            to: timesheet.customerEmail,
            subject: `${appName}: Timesheet ${timesheet.timesheetCode}`,
            template: "timesheet.html",
            variables: {
                LOGO_HTML: logoHtml,
                CUSTOMER_NAME: timesheet.companyName || "Customer",
                SENDER_NAME: sender.name || "",
                COMPANY_NAME: companySettings.companyName || appName,
                SENDER_PHONE: sender.phone || "",
            },
            attachments: [{ filename: `${timesheet.timesheetCode}.pdf`, content: buffer }],
            fromEmail: session.email,
            fromName: sender.name || undefined,
        });

        await logActivity("TIMESHEET", id, "SENT", `Timesheet ${timesheet.timesheetCode} emailed to ${timesheet.customerEmail}`);
        return NextResponse.json({ message: "Timesheet emailed successfully" });
    } catch (error) {
        console.error("Failed to email timesheet:", error);
        return NextResponse.json({ message: "Error sending email" }, { status: 500 });
    }
}
