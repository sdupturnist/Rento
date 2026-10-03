import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { z } from "zod";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { canReadSettings } from "@/app/lib/settings-read-access";
import { logActivity } from "@/app/lib/logger";
import { assignmentCodeFields, strictBool, firstIssueMessage } from "@/app/lib/settings-validation";

const optBool = (def) => z.preprocess((v) => (v === undefined || v === null ? def : v), strictBool);
const updateSettingsSchema = z.object({
    ...assignmentCodeFields,
    enforceStrictAvailabilityLock: optBool(true),
    defaultEnableAutoTimeLogs: optBool(true),
    includeWeekendsForAutoLogs: optBool(false),
    defaultBillingCycle: z.enum(["HOURLY", "DAILY"]).default("DAILY"),
    defaultWithOperator: optBool(false),
});

export async function GET(request) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await canReadSettings(session, "assignment");
    if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    let [rows] = await dbTenant("SELECT * FROM `assignment_settings` LIMIT 1");
    let settings = rows?.[0];

    if (!settings) {
        await dbTenant(`
            INSERT INTO \`assignment_settings\`
            (codePrefix, codeStartingNumber, codePadding, enforceStrictAvailabilityLock, defaultEnableAutoTimeLogs, includeWeekendsForAutoLogs, defaultBillingCycle, defaultWithOperator, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())
        `, ["ASG", 1001, 4, 1, 1, 0, "DAILY", 0]);
        [rows] = await dbTenant("SELECT * FROM `assignment_settings` LIMIT 1");
        settings = rows?.[0];
    }
    return NextResponse.json(coerceSettingsBooleans(settings));
}

function coerceSettingsBooleans(settings) {
    if (!settings) return settings;
    return {
        ...settings,
        enforceStrictAvailabilityLock: !!settings.enforceStrictAvailabilityLock,
        defaultEnableAutoTimeLogs: !!settings.defaultEnableAutoTimeLogs,
        includeWeekendsForAutoLogs: !!settings.includeWeekendsForAutoLogs,
        defaultWithOperator: !!settings.defaultWithOperator,
    };
}

export async function PUT(request) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canEdit = await verifySessionPermission(session, "Settings", "Edit");
    if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    try {
        const body = await request.json();
        const data = updateSettingsSchema.parse(body);

        let [rows] = await dbTenant("SELECT * FROM `assignment_settings` LIMIT 1");
        let settings = rows?.[0];

        if (!settings) {
            await dbTenant(`
                INSERT INTO \`assignment_settings\`
                (codePrefix, codeStartingNumber, codePadding, enforceStrictAvailabilityLock, defaultEnableAutoTimeLogs, includeWeekendsForAutoLogs, defaultBillingCycle, defaultWithOperator, updatedAt)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())
            `, [data.codePrefix, data.codeStartingNumber, data.codePadding,
                data.enforceStrictAvailabilityLock ? 1 : 0,
                data.defaultEnableAutoTimeLogs ? 1 : 0,
                data.includeWeekendsForAutoLogs ? 1 : 0,
                data.defaultBillingCycle, data.defaultWithOperator ? 1 : 0]);
        } else {
            await dbTenant(`
                UPDATE \`assignment_settings\` SET
                codePrefix = ?, codeStartingNumber = ?, codePadding = ?,
                enforceStrictAvailabilityLock = ?, defaultEnableAutoTimeLogs = ?,
                includeWeekendsForAutoLogs = ?, defaultBillingCycle = ?, defaultWithOperator = ?,
                updatedAt = NOW()
                WHERE id = ?
            `, [data.codePrefix, data.codeStartingNumber, data.codePadding,
                data.enforceStrictAvailabilityLock ? 1 : 0,
                data.defaultEnableAutoTimeLogs ? 1 : 0,
                data.includeWeekendsForAutoLogs ? 1 : 0,
                data.defaultBillingCycle, data.defaultWithOperator ? 1 : 0,
                settings.id]);
        }

        [rows] = await dbTenant("SELECT * FROM `assignment_settings` LIMIT 1");
        await logActivity("SETTINGS", 0, "UPDATE", "Assignment settings updated");
        return NextResponse.json(coerceSettingsBooleans(rows?.[0]));
    } catch (error) {
        if (error instanceof z.ZodError) {
            return NextResponse.json({ message: firstIssueMessage(error.issues), errors: error.issues }, { status: 400 });
        }
        console.error("Error updating assignment settings:", error);
        return NextResponse.json({ message: "Error updating settings" }, { status: 500 });
    }
}
