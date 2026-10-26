import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { buildDTLQuery, aggregateLogsIntoLines, insertTimesheetLines } from "@/app/lib/timesheet-helpers";
import { ensureDailyTimeLogColumns } from "@/app/lib/daily-time-log-columns";
import { ensureTimesheetLineColumns } from "@/app/lib/timesheet-line-columns";
import { ensureTimesheetColumns } from "@/app/lib/timesheet-schema";
import { getLabourSettingsStrict } from "@/app/lib/labour-mode";
import { isFlagOff } from "@/app/lib/db-flags";
import { resolveDayHourLimits } from "@/app/lib/hour-split";
import { normalizeMonthlyRateBasis } from "@/app/lib/rent-type-snapshot";

export async function POST(request, props) {
    const params = await props.params;
    const session = await verifySession();
    const canRegenerate = session ? await verifySessionPermission(session, "Timesheet", "Regenerate") : false;
    if (!session || !canRegenerate) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
        await ensureDailyTimeLogColumns();
        await ensureTimesheetLineColumns();
        await ensureTimesheetColumns();

        const id = parseInt(params.id);
        const [tsRows] = await dbTenant("SELECT * FROM `timesheets` WHERE id = ?", [id]);
        const timesheet = tsRows?.[0];
        if (!timesheet) return NextResponse.json({ error: "Timesheet not found" }, { status: 404 });

        if (timesheet.status === "INVOICED" || timesheet.approvedAt) {
            return NextResponse.json({ error: "Cannot regenerate approved or invoiced timesheet." }, { status: 403 });
        }

        const [tsSettingsRows] = await dbTenant("SELECT * FROM `timesheet_settings` LIMIT 1");
        const timesheetSettings = tsSettingsRows?.[0] || {};
        if (isFlagOff(timesheetSettings.allowRegenerationBeforeInvoice)) {
            return NextResponse.json({ error: "Regeneration is disabled in settings." }, { status: 403 });
        }

        const [settingsRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
        const companySettings = settingsRows?.[0] || {};
        const overtimeMultiplier = Number(companySettings.overtimeMultiplier || 1.5);
        const holidayMultiplier = Number(companySettings.holidayMultiplier || 2.0);
        const weekendTreatedAs = companySettings.weekendTreatedAs || "OVERTIME";
        const monthlyRateBasis = normalizeMonthlyRateBasis(companySettings.monthlyRateBasis);

        // Same resolution as the log generators: project value (> 0) over company value; a project 0 means "not set".
        let projLimits = {};
        if (timesheet.projectId) {
            const [[proj]] = await dbTenant("SELECT fullDayHours, overtimeStartsAfter FROM `projects` WHERE id = ? LIMIT 1", [timesheet.projectId]);
            if (proj) projLimits = { projectFullDayHours: proj.fullDayHours, projectOvertimeStartsAfter: proj.overtimeStartsAfter };
        }
        const { fullDayLimit: fullDayHours, otLimit: overtimeStartsAfter } = resolveDayHourLimits({
            ...projLimits,
            globalFullDayHours: Number(companySettings.fullDayHours || 8),
            globalOvertimeStartsAfter: companySettings.overtimeStartsAfter,
        });

        const isInternal = !!timesheet.isInternal;

        // mysql2 returns DATE columns as local-midnight Dates: read them with local accessors.
        const formatDBDate = (date) => {
            if (!date) return null;
            const d = new Date(date);
            if (isNaN(d.getTime())) return null;
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const dStr = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${dStr}`;
        };
        const periodStartStr = `${formatDBDate(timesheet.periodStart)} 00:00:00`;
        const periodEndStr = `${formatDBDate(timesheet.periodEnd)} 23:59:59`;

        const [assignmentRows] = await dbTenant("SELECT assignmentId FROM `timesheet_assignments` WHERE timesheetId = ?", [id]);
        const assignmentIds = (assignmentRows || []).map(r => r.assignmentId);

        const { sql: logQuery, params: logParams } = buildDTLQuery({
            isInternal,
            customerId: timesheet.customerId,
            projectId: timesheet.projectId,
            periodStart: periodStartStr,
            periodEnd: periodEndStr,
            assignmentIds
        });
        const [logs] = await dbTenant(logQuery, logParams);
        if (!logs || logs.length === 0) return NextResponse.json({ error: "No time logs found for the period anymore." }, { status: 404 });

        // Regenerate keeps the OT switch snapshotted at the original generation; only a
        // legacy timesheet with no snapshot falls back to the live setting (and then stores it).
        const labourOtEnabled = timesheet.labourOtEnabled === null || timesheet.labourOtEnabled === undefined
            ? (await getLabourSettingsStrict()).labourOtEnabled
            : Number(timesheet.labourOtEnabled) !== 0;
        const linesToCreate = aggregateLogsIntoLines(logs, { fullDayHours, overtimeStartsAfter, overtimeMultiplier, holidayMultiplier, weekendTreatedAs, labourOtEnabled, monthlyRateBasis });

        // Fetch project LPO to carry forward to timesheet during regeneration
        let projectLpo = { lpoNumber: null, lpoAttachmentPath: null, lpoAttachmentName: null };
        if (!isInternal && timesheet.projectId) {
            const [[proj]] = await dbTenant(
                "SELECT lpoNumber, lpoAttachmentPath, lpoAttachmentName FROM `projects` WHERE id = ? LIMIT 1",
                [timesheet.projectId]
            );
            if (proj) projectLpo = proj;
        }

        await withTenantTransaction(async (tx) => {
            await tx.execute("DELETE FROM `timesheet_lines` WHERE timesheetId = ?", [id]);
            await tx.execute(`
                UPDATE \`timesheets\` SET
                    standardRateMultiplier = ?, overtimeMultiplier = ?, holidayMultiplier = ?,
                    lpoNumber = ?, lpoAttachmentPath = ?, lpoAttachmentName = ?,
                    generatedBy = ?, generatedAt = NOW(), updatedAt = NOW()
                WHERE id = ?
            `, [
                1.0, overtimeMultiplier, holidayMultiplier,
                projectLpo.lpoNumber || null, projectLpo.lpoAttachmentPath || null, projectLpo.lpoAttachmentName || null,
                Number(session.userId), id
            ]);

            // Billing basis frozen with the lines: invoices price from these, never the live settings.
            await tx.execute("UPDATE `timesheets` SET labourOtEnabled = ?, fullDayHoursSnapshot = ?, monthlyRateBasisSnapshot = ? WHERE id = ?", [labourOtEnabled ? 1 : 0, fullDayHours, monthlyRateBasis, id]);
            await insertTimesheetLines(tx, id, linesToCreate);
        });

        const [finalRows] = await dbTenant("SELECT * FROM `timesheets` WHERE id = ?", [id]);
        await logActivity("TIMESHEET", id, "REGENERATE", `Timesheet ${timesheet.timesheetCode} regenerated`);
        return NextResponse.json(finalRows[0]);
    } catch (error) {
        console.error("Failed to regenerate timesheet:", error);
        return NextResponse.json({ error: "Failed to regenerate timesheet" }, { status: 500 });
    }
}
