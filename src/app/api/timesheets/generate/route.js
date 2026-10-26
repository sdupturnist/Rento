import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { startOfDay, endOfDay, format } from "date-fns";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { buildDTLQuery, aggregateLogsIntoLines, insertTimesheetLines, findZeroBilledResources } from "@/app/lib/timesheet-helpers";
import { ensureTimesheetSettingsColumns } from "@/app/lib/timesheet-settings-schema";
import { ensureTimesheetColumns } from "@/app/lib/timesheet-schema";
import { ensureDailyTimeLogColumns } from "@/app/lib/daily-time-log-columns";
import { ensureTimesheetLineColumns } from "@/app/lib/timesheet-line-columns";
import { getLabourSettingsStrict } from "@/app/lib/labour-mode";
import { AppError } from "@/app/lib/errors";
import { resolveDayHourLimits } from "@/app/lib/hour-split";
import { normalizeMonthlyRateBasis } from "@/app/lib/rent-type-snapshot";

// Thrown inside the creating transaction when the locked re-check finds an overlapping timesheet.
class TimesheetOverlapError extends Error {
    constructor(body) {
        super(body.error);
        this.body = body;
    }
}

export async function POST(request) {
    const session = await verifySession();
    const canGenerate = session ? await verifySessionPermission(session, "Timesheet", "Generate") : false;
    if (!session || !canGenerate) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });


    try {
        const body = await request.json();
        const { customerId, projectId, periodStart, periodEnd, generatedBy, isInternal, assignmentIds } = body;

        if (!isInternal && !customerId && !projectId) {
            return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
        }
        if (!periodStart || !periodEnd) {
            return NextResponse.json({ error: "Period dates required" }, { status: 400 });
        }
        if (!assignmentIds || !Array.isArray(assignmentIds) || assignmentIds.length === 0) {
            return NextResponse.json({ error: "At least one assignment must be selected." }, { status: 400 });
        }

        const start = `${periodStart} 00:00:00`;
        const end = `${periodEnd} 23:59:59`;
        const generatedByUserId = generatedBy || session.userId || null;

        // 1. Duplicate/Overlap Protection
        // Runs once up front (fast fail) and AGAIN inside the creating transaction under a row
        // lock (see below) - two simultaneous generates can no longer both pass the check.
        const selectedIds = assignmentIds.map(Number);
        const findOverlapConflict = async (run) => {
            let existingRows;
            if (isInternal) {
                [existingRows] = await run(`
                    SELECT t.id, t.timesheetCode, t.periodStart, t.periodEnd, t.status, t.approvedAt,
                           GROUP_CONCAT(ta.assignmentId) as assignmentIdsStr
                    FROM \`timesheets\` t
                    LEFT JOIN \`timesheet_assignments\` ta ON t.id = ta.timesheetId
                    WHERE t.isInternal = 1 AND t.periodStart <= ? AND t.periodEnd >= ?
                    GROUP BY t.id
                `, [end, start]);
            } else {
                [existingRows] = await run(`
                    SELECT t.id, t.timesheetCode, t.periodStart, t.periodEnd, t.status, t.approvedAt,
                           GROUP_CONCAT(ta.assignmentId) as assignmentIdsStr
                    FROM \`timesheets\` t
                    LEFT JOIN \`timesheet_assignments\` ta ON t.id = ta.timesheetId
                    WHERE t.customerId = ? AND (t.projectId = ? OR (t.projectId IS NULL AND ? IS NULL)) AND t.isInternal = 0
                      AND t.periodStart <= ? AND t.periodEnd >= ?
                    GROUP BY t.id
                `, [customerId, projectId || null, projectId || null, end, start]);
            }

            for (const row of existingRows || []) {
                const rowAssignments = row.assignmentIdsStr ? row.assignmentIdsStr.split(",").map(Number) : [];
                const intersection = selectedIds.filter(id => rowAssignments.includes(id));
                if (intersection.length > 0) {
                    const isExactMatch = selectedIds.length === rowAssignments.length && selectedIds.every(id => rowAssignments.includes(id));
                    const existingPeriodStartStr = format(new Date(row.periodStart), "yyyy-MM-dd");
                    const existingPeriodEndStr = format(new Date(row.periodEnd), "yyyy-MM-dd");
                    const isSamePeriod = existingPeriodStartStr === periodStart && existingPeriodEndStr === periodEnd;

                    if (isExactMatch && isSamePeriod) {
                        return {
                            error: `A timesheet (${row.timesheetCode}) already exists for this exact same period and assignments.`,
                            existingId: row.id,
                            conflictType: "EXACT",
                            existingCode: row.timesheetCode,
                            isApproved: row.status === "INVOICED" || row.approvedAt !== null,
                            existingPeriod: `${existingPeriodStartStr} to ${existingPeriodEndStr}`
                        };
                    }

                    return {
                        error: `Selected assignments fall under an existing timesheet (${row.timesheetCode}) for the period ${existingPeriodStartStr} to ${existingPeriodEndStr}.`,
                        existingId: row.id,
                        conflictType: "PARTIAL",
                        existingCode: row.timesheetCode,
                        existingPeriod: `${existingPeriodStartStr} to ${existingPeriodEndStr}`
                    };
                }
            }
            return null;
        };
        const earlyConflict = await findOverlapConflict(dbTenant);
        if (earlyConflict) return NextResponse.json(earlyConflict, { status: 409 });

        // 2. Fetch Settings
        const [settingsRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
        const companySettings = settingsRows?.[0] || {};
        const overtimeMultiplier = Number(companySettings.overtimeMultiplier || 1.5);
        const holidayMultiplier = Number(companySettings.holidayMultiplier || 2.0);
        const weekendTreatedAs = companySettings.weekendTreatedAs || "OVERTIME";
        const monthlyRateBasis = normalizeMonthlyRateBasis(companySettings.monthlyRateBasis);

        // Same resolution as the log generators: project value (> 0) over company value; a project 0 means "not set".
        let projLimits = {};
        if (projectId) {
            const [[proj]] = await dbTenant("SELECT fullDayHours, overtimeStartsAfter FROM `projects` WHERE id = ? LIMIT 1", [projectId]);
            if (proj) projLimits = { projectFullDayHours: proj.fullDayHours, projectOvertimeStartsAfter: proj.overtimeStartsAfter };
        }
        const { fullDayLimit: fullDayHours, otLimit: overtimeStartsAfter } = resolveDayHourLimits({
            ...projLimits,
            globalFullDayHours: Number(companySettings.fullDayHours || 8),
            globalOvertimeStartsAfter: companySettings.overtimeStartsAfter,
        });

        // 3. Fetch Daily Logs — filtered by selected assignmentIds
        const { sql: logQuery, params: logParams } = buildDTLQuery({
            isInternal,
            customerId,
            projectId,
            periodStart: start,
            periodEnd: end,
            assignmentIds: selectedIds
        });
        const [logs] = await dbTenant(logQuery, logParams);
        if (!logs || logs.length === 0) return NextResponse.json({ error: "No time logs found for selected assignments in this period" }, { status: 404 });

        // 4. Aggregation — one line per resource per day (Detailed mode)
        // The labour OT switch is snapshotted onto the timesheet header below.
        const { labourOtEnabled } = await getLabourSettingsStrict();
        const linesToCreate = aggregateLogsIntoLines(logs, { fullDayHours, overtimeStartsAfter, overtimeMultiplier, holidayMultiplier, weekendTreatedAs, labourOtEnabled, monthlyRateBasis });

        // Fetch project LPO to carry forward to timesheet
        let projectLpo = { lpoNumber: null, lpoAttachmentPath: null, lpoAttachmentName: null };
        if (!isInternal && projectId) {
            const [[proj]] = await dbTenant(
                "SELECT lpoNumber, lpoAttachmentPath, lpoAttachmentName FROM `projects` WHERE id = ? LIMIT 1",
                [projectId]
            );
            if (proj) projectLpo = proj;
        }

        await ensureTimesheetSettingsColumns();
        await ensureTimesheetColumns();
        await ensureDailyTimeLogColumns();
        await ensureTimesheetLineColumns();
        const [[tsSettings]] = await dbTenant("SELECT defaultIncludeVehicleDetailsInPdf, defaultIncludeOperatorInPdf, defaultIncludeShiftTimeInPdf, defaultIncludeBilledHoursInPdf FROM `timesheet_settings` LIMIT 1");
        const defaultIncludeVehicleDetailsInPdf = tsSettings?.defaultIncludeVehicleDetailsInPdf ? 1 : 0;
        const defaultIncludeOperatorInPdf = tsSettings?.defaultIncludeOperatorInPdf ? 1 : 0;
        const defaultIncludeShiftTimeInPdf = tsSettings?.defaultIncludeShiftTimeInPdf === undefined ? 1 : (tsSettings.defaultIncludeShiftTimeInPdf ? 1 : 0);
        const defaultIncludeBilledHoursInPdf = tsSettings?.defaultIncludeBilledHoursInPdf ? 1 : 0;

        // 5. Transaction
        const resultId = await withTenantTransaction(async (tx) => {
            // Serialise concurrent generates for the same customer/project (or internal) by locking
            // that parent row FIRST (a locking read, so no consistent-read snapshot is taken yet),
            // then re-run the overlap check on a fresh snapshot.
            if (!isInternal && customerId) await tx.execute("SELECT id FROM `customers` WHERE id = ? FOR UPDATE", [customerId]);
            else if (!isInternal && projectId) await tx.execute("SELECT id FROM `projects` WHERE id = ? FOR UPDATE", [projectId]);
            else await tx.execute("SELECT id FROM `company_settings` LIMIT 1 FOR UPDATE");
            const lateConflict = await findOverlapConflict((sql, params) => tx.execute(sql, params));
            if (lateConflict) throw new TimesheetOverlapError(lateConflict);

            const { code } = await reserveSequentialCode(tx, {
                tableName: "timesheet_settings",
                createSql: "INSERT INTO `timesheet_settings` (codePrefix, startingNumber, numberPadding, updatedAt) VALUES (?, ?, ?, NOW())",
                createParams: ["TS", 1, 5],
                prefixField: "codePrefix",
                numberField: "startingNumber",
                paddingField: "numberPadding",
                separator: "-",
                entityTableName: "timesheets",
                entityCodeField: "timesheetCode",
            });

            const [tsRes] = await tx.execute(`
                INSERT INTO \`timesheets\` (
                    timesheetCode, customerId, projectId, periodStart, periodEnd,
                    isInternal,
                    standardRateMultiplier, overtimeMultiplier, holidayMultiplier,
                    generatedBy, status,
                    lpoNumber, lpoAttachmentPath, lpoAttachmentName,
                    includeVehicleDetailsInPdf, includeOperatorInPdf, includeShiftTimeInPdf, includeBilledHoursInPdf,
                    generatedAt, createdAt, updatedAt
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW(), NOW())
            `, [
                code,
                isInternal ? null : (customerId || null),
                isInternal ? null : (projectId || null),
                start, end,
                isInternal ? 1 : 0,
                1.0, overtimeMultiplier, holidayMultiplier,
                generatedByUserId, "DRAFT",
                projectLpo.lpoNumber || null,
                projectLpo.lpoAttachmentPath || null,
                projectLpo.lpoAttachmentName || null,
                defaultIncludeVehicleDetailsInPdf, defaultIncludeOperatorInPdf, defaultIncludeShiftTimeInPdf, defaultIncludeBilledHoursInPdf,
            ]);

            const tsId = tsRes.insertId;
            // Billing basis frozen with the lines: invoices price from these, never the live settings.
            await tx.execute("UPDATE `timesheets` SET labourOtEnabled = ?, fullDayHoursSnapshot = ?, monthlyRateBasisSnapshot = ? WHERE id = ?", [labourOtEnabled ? 1 : 0, fullDayHours, monthlyRateBasis, tsId]);

            // Insert assignment mappings
            for (const assignId of selectedIds) {
                await tx.execute("INSERT INTO `timesheet_assignments` (timesheetId, assignmentId) VALUES (?, ?)", [tsId, assignId]);
            }

            await insertTimesheetLines(tx, tsId, linesToCreate);
            return tsId;
        });

        const [finalRows] = await dbTenant("SELECT * FROM `timesheets` WHERE id = ?", [resultId]);
        const result = finalRows[0];

        await logActivity("Timesheet", result.id, "CREATE", `Timesheet ${result.timesheetCode} generated`);

        // `warnings`: resources that bill 0 (zero/missing rate). Additive and non-blocking.
        return NextResponse.json({ ...result, warnings: findZeroBilledResources(linesToCreate) });
    } catch (error) {
        if (error instanceof TimesheetOverlapError) {
            return NextResponse.json(error.body, { status: 409 });
        }
        if (error instanceof AppError) {
            return NextResponse.json({ error: error.message }, { status: error.status });
        }
        if (error?.code === "ER_DUP_ENTRY" || error?.errno === 1062) {
            // Only reachable on a database that still has the old UNIQUE(customerId, projectId,
            // periodStart, periodEnd) key, i.e. db_scripts/apply-timesheet-period-key.js has not been
            // run yet. Assignments no longer need to be unique per period; the overlap check above
            // already stops the same assignment being billed twice.
            const codeClash = String(error?.sqlMessage || error?.message || "").includes("timesheetCode");
            return NextResponse.json({
                error: codeClash
                    ? "That timesheet number was just taken by another timesheet. Please try again."
                    : "The database still enforces the old one-timesheet-per-period rule. Ask your administrator to run: node db_scripts/apply-timesheet-period-key.js",
                conflictType: codeClash ? "CODE" : "PERIOD_UNIQUE_LEGACY",
            }, { status: 409 });
        }
        console.error("Failed to generate timesheet:", error);
        return NextResponse.json({ error: "Failed to generate timesheet" }, { status: 500 });
    }
}
