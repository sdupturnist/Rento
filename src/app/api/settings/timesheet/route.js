import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { canReadSettings } from "@/app/lib/settings-read-access";
import { logActivity } from "@/app/lib/logger";
import { ensureTimesheetSettingsColumns } from "@/app/lib/timesheet-settings-schema";
import { timesheetSettingsSchema, firstIssueMessage } from "@/app/lib/settings-validation";
import { ZodError } from "zod";

const defaults = {
    codePrefix: "TS",
    startingNumber: 1,
    numberPadding: 5,
    allowRegenerationBeforeInvoice: true,
    lockTimesheetAfterInvoice: true,
    hideCompletedAssignments: false,
    defaultIncludeVehicleDetailsInPdf: false,
    defaultIncludeOperatorInPdf: false,
    defaultIncludeShiftTimeInPdf: true,
    defaultIncludeBilledHoursInPdf: false,
};

export async function GET() {
    const session = await verifySession();
    const canView = session ? await canReadSettings(session, "timesheet") : false;
    if (!session || !canView) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
        await ensureTimesheetSettingsColumns();
        const [rows] = await dbTenant("SELECT * FROM `timesheet_settings` LIMIT 1");
        return NextResponse.json(rows?.[0] || defaults);
    } catch (error) {
        console.error("Failed to fetch timesheet settings:", error);
        return NextResponse.json({ error: "Failed to fetch timesheet settings" }, { status: 500 });
    }
}

export async function PUT(request) {
    const session = await verifySession();
    const canEdit = session ? await verifySessionPermission(session, "Settings", "Edit") : false;
    if (!session || !canEdit) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
        await ensureTimesheetSettingsColumns();
        const body = await request.json();
        const { codePrefix, startingNumber, numberPadding, allowRegenerationBeforeInvoice, lockTimesheetAfterInvoice, hideCompletedAssignments, defaultIncludeVehicleDetailsInPdf, defaultIncludeOperatorInPdf, defaultIncludeShiftTimeInPdf, defaultIncludeBilledHoursInPdf } = timesheetSettingsSchema.parse(body);

        const [rows] = await dbTenant("SELECT id FROM `timesheet_settings` LIMIT 1");
        const existing = rows?.[0];

        if (existing) {
            await dbTenant(`
                UPDATE \`timesheet_settings\` SET
                    codePrefix = ?, startingNumber = ?, numberPadding = ?,
                    allowRegenerationBeforeInvoice = ?, lockTimesheetAfterInvoice = ?, hideCompletedAssignments = ?,
                    defaultIncludeVehicleDetailsInPdf = ?, defaultIncludeOperatorInPdf = ?, defaultIncludeShiftTimeInPdf = ?, defaultIncludeBilledHoursInPdf = ?, updatedAt = NOW()
                WHERE id = ?
            `, [
                codePrefix, startingNumber, numberPadding,
                allowRegenerationBeforeInvoice ? 1 : 0, lockTimesheetAfterInvoice ? 1 : 0, hideCompletedAssignments ? 1 : 0,
                defaultIncludeVehicleDetailsInPdf ? 1 : 0, defaultIncludeOperatorInPdf ? 1 : 0, defaultIncludeShiftTimeInPdf ? 1 : 0, defaultIncludeBilledHoursInPdf ? 1 : 0, existing.id
            ]);
        } else {
            await dbTenant(`
                INSERT INTO \`timesheet_settings\` (
                    codePrefix, startingNumber, numberPadding,
                    allowRegenerationBeforeInvoice, lockTimesheetAfterInvoice, hideCompletedAssignments,
                    defaultIncludeVehicleDetailsInPdf, defaultIncludeOperatorInPdf, defaultIncludeShiftTimeInPdf, defaultIncludeBilledHoursInPdf, updatedAt
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
            `, [
                codePrefix, startingNumber, numberPadding,
                allowRegenerationBeforeInvoice ? 1 : 0, lockTimesheetAfterInvoice ? 1 : 0, hideCompletedAssignments ? 1 : 0,
                defaultIncludeVehicleDetailsInPdf ? 1 : 0, defaultIncludeOperatorInPdf ? 1 : 0, defaultIncludeShiftTimeInPdf ? 1 : 0, defaultIncludeBilledHoursInPdf ? 1 : 0
            ]);
        }

        const [updRows] = await dbTenant("SELECT * FROM `timesheet_settings` LIMIT 1");
        await logActivity("SETTINGS", 0, "UPDATE", "Timesheet settings updated");
        return NextResponse.json(updRows[0]);
    } catch (error) {
        if (error instanceof ZodError) return NextResponse.json({ error: firstIssueMessage(error.issues), message: firstIssueMessage(error.issues), errors: error.issues }, { status: 400 });
        console.error("Failed to update timesheet settings:", error);
        return NextResponse.json({ error: "Failed to update timesheet settings" }, { status: 500 });
    }
}
