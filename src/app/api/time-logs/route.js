import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { z } from "zod";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { toLocalDateStr } from "@/app/lib/date-utils";
import { ensureDailyTimeLogColumns } from "@/app/lib/daily-time-log-columns";
import { findBlockingTimesheet, describeBlockingTimesheet } from "@/app/lib/timesheet-helpers";
import { computeShiftStartAt, computeShiftEndAt, formatShiftLabel, isValidShiftTimeString } from "@/app/lib/shift-utils";
import { checkTimeLogShiftConflict, checkFutureBlockShiftConflict } from "@/app/lib/availability";
import { splitOperatorHours, splitLabourHours, resolveDayHourLimits, manualDayTreatment, isWeekendDate } from "@/app/lib/hour-split";
import { getLabourSettingsStrict } from "@/app/lib/labour-mode";
import { zodErrorBody } from "@/app/lib/zod-response";
import { parsePaging } from "@/app/lib/paging";
import { escapeLike } from "@/app/lib/sql-like";

const timeLogSchema = z.object({
    date: z.coerce.date(),
    assignmentId: z.coerce.number(),
    assignmentBlockId: z.coerce.number(),
    workType: z.string().optional().nullable(),
    workedHours: z.coerce.number().min(0).max(24).default(0),
    quantity: z.coerce.number().min(0).optional().nullable(),
    isWeekend: z.coerce.boolean().default(false),
    isHoliday: z.coerce.boolean().default(false),
    // A manual entry can flag itself as a one-off timed shift independent of whatever
    // the underlying block is configured with — undefined means "inherit from the block"
    // (unchanged legacy behaviour), matching the same override semantics as the PUT route.
    isTimedShift: z.coerce.boolean().optional(),
    shiftStartTime: z.string().nullable().optional(),
    remarks: z.string().optional().nullable(),
});

export async function GET(request) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await verifySessionPermission(session, "Daily Time Logs", "View");
    if (!canView)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const { page, perPage } = parsePaging(searchParams, { defaultPerPage: 50 });
    const from = searchParams.get("from");
    const to = searchParams.get("to");
    const assignmentId = searchParams.get("assignmentId");
    const customerId = searchParams.get("customerId");
    const vehicleId = searchParams.get("vehicleId");
    const blockType = searchParams.get("blockType");
    const search = searchParams.get("search");

    const conditions = [];
    const params = [];

    let fromDateStr = null;
    let toDateStr = null;
    if (from) fromDateStr = `${from.substring(0, 10)} 00:00:00`;
    if (to) toDateStr = `${to.substring(0, 10)} 23:59:59.999`;

    if (fromDateStr && toDateStr) { conditions.push("dtl.date BETWEEN ? AND ?"); params.push(fromDateStr, toDateStr); }
    else if (fromDateStr) { conditions.push("dtl.date >= ?"); params.push(fromDateStr); }
    else if (toDateStr) { conditions.push("dtl.date <= ?"); params.push(toDateStr); }
    if (assignmentId) { conditions.push("dtl.assignmentId = ?"); params.push(parseInt(assignmentId)); }
    if (customerId) { conditions.push("dtl.customerId = ?"); params.push(parseInt(customerId)); }
    if (vehicleId) { conditions.push("dtl.vehicleId = ?"); params.push(parseInt(vehicleId)); }
    if (blockType) { conditions.push("dtl.blockType = ?"); params.push(blockType); }
    if (search) {
        conditions.push(`(
            a.assignmentCode LIKE ? OR 
            c.companyName LIKE ? OR 
            p.name LIKE ? OR 
            v.regNo LIKE ? OR 
            v.vehicleCode LIKE ? OR 
            vb.name LIKE ? OR 
            vm.name LIKE ? OR 
            o.name LIKE ? OR 
            o.operatorCode LIKE ? OR 
            mat.name LIKE ? OR 
            lab.labourType LIKE ? OR 
            dtl.resourceNameSnapshot LIKE ? OR 
            dtl.workType LIKE ? OR 
            dtl.blockType LIKE ? OR 
            dtl.remarks LIKE ?
        )`);
        const s = `%${escapeLike(search)}%`;
        params.push(s, s, s, s, s, s, s, s, s, s, s, s, s, s, s);
    }

    const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";

    try {
        const offset = (page - 1) * perPage;
        // Explicit columns, not dtl.* — daily_time_logs is the one table here that grows
        // unbounded over time, and TimeLogList/BulkTimeLogEntry (the only two callers) never
        // read the FK id columns (vehicleId/operatorId/materialId/labourTypeId/customerId/
        // projectId — the join-derived name columns below cover what's displayed),
        // rateSnapshot/operatorRateSnapshot/detourBlockId, regular/overtime/holidayHours (only
        // workedHours is shown), remarks, or createdAt/updatedAt. a.id IS selected (aliased,
        // since dtl.id is already selected above) — TimeLogList links each row's Assignment
        // cell to an assignment quick-view popup, which needs the id, not just the code.
        const [timeLogs] = await dbTenant(`
            SELECT dtl.id, dtl.date, dtl.blockType, dtl.assignmentBlockId, dtl.workedHours, dtl.quantity,
                   dtl.isWeekend, dtl.isHoliday, dtl.autoGenerated, dtl.isTimedShift, dtl.shiftStartAt,
                   dtl.resourceNameSnapshot, dtl.customerId, dtl.projectId, dtl.labourMode,
                   a.id as assignment_id, a.assignmentCode,
                   c.companyName as customer_companyName,
                   p.name as project_name,
                   v.regNo as vehicle_regNo,
                   v.vehicleCode as vehicle_code,
                   vb.name as vehicle_brand,
                   vm.name as vehicle_model,
                   vt.name as vehicle_type,
                   o.name as operator_name,
                   mat.name as material_name,
                   lab.labourType as labour_type_name
            FROM \`daily_time_logs\` dtl
            LEFT JOIN \`assignments\` a ON a.id = dtl.assignmentId
            LEFT JOIN \`customers\` c ON c.id = dtl.customerId
            LEFT JOIN \`projects\` p ON p.id = dtl.projectId
            LEFT JOIN \`vehicles\` v ON v.id = dtl.vehicleId
            LEFT JOIN \`vehicle_brands\` vb ON vb.id = v.brandId
            LEFT JOIN \`vehicle_models\` vm ON vm.id = v.modelId
            LEFT JOIN \`vehicle_types\` vt ON vt.id = v.typeId
            LEFT JOIN \`operators\` o ON o.id = dtl.operatorId
            LEFT JOIN \`materials\` mat ON mat.id = dtl.materialId
            LEFT JOIN \`labours\` lab ON lab.id = dtl.labourTypeId
            ${where}
            ORDER BY dtl.date DESC, dtl.id DESC
            LIMIT ${perPage} OFFSET ${offset}
        `, params);

        const [countResult] = await dbTenant(`
            SELECT COUNT(*) as total FROM \`daily_time_logs\` dtl
            LEFT JOIN \`assignments\` a ON a.id = dtl.assignmentId
            LEFT JOIN \`customers\` c ON c.id = dtl.customerId
            LEFT JOIN \`projects\` p ON p.id = dtl.projectId
            LEFT JOIN \`vehicles\` v ON v.id = dtl.vehicleId
            LEFT JOIN \`vehicle_brands\` vb ON vb.id = v.brandId
            LEFT JOIN \`vehicle_models\` vm ON vm.id = v.modelId
            LEFT JOIN \`vehicle_types\` vt ON vt.id = v.typeId
            LEFT JOIN \`operators\` o ON o.id = dtl.operatorId
            LEFT JOIN \`materials\` mat ON mat.id = dtl.materialId
            LEFT JOIN \`labours\` lab ON lab.id = dtl.labourTypeId
            ${where}
        `, params);

        const result = (timeLogs || []).map(row => ({
            ...row,
            assignment: row.assignment_id ? { id: row.assignment_id, assignmentCode: row.assignmentCode } : null,
            customer: row.customer_companyName ? { companyName: row.customer_companyName } : null,
            project: row.project_name ? { name: row.project_name } : null,
            vehicle: row.vehicle_regNo ? {
                regNo: row.vehicle_regNo,
                vehicleCode: row.vehicle_code,
                brand: { name: row.vehicle_brand },
                model: { name: row.vehicle_model },
                vehicleType: { name: row.vehicle_type },
            } : null,
            operator: row.operator_name ? { name: row.operator_name } : null,
            material: row.material_name ? { name: row.material_name } : null,
            labour: row.labour_type_name ? { labourType: row.labour_type_name } : null,
        }));

        return NextResponse.json({ timeLogs: result, total: countResult[0]?.total || 0, page, perPage });
    } catch (error) {
        console.error("Error fetching time logs - Full Error:", error);
        return NextResponse.json({ message: "Error fetching time logs" }, { status: 500 });
    }
}

export async function POST(request) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    // Creating needs "Add" (what the New page gates on) or "Edit" (the original requirement, kept).
    const canEdit = ((await verifySessionPermission(session, "Daily Time Logs", "Add")) || (await verifySessionPermission(session, "Daily Time Logs", "Edit")));
    if (!canEdit)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });


    try {
        await ensureDailyTimeLogColumns();

        const body = await request.json();
        const data = timeLogSchema.parse(body);

        // Fetch assignment
        const [assignRows] = await dbTenant(`SELECT * FROM \`assignments\` WHERE id = ? LIMIT 1`, [data.assignmentId]);
        const assignment = assignRows?.[0];
        if (!assignment)
            return NextResponse.json({ message: "Assignment not found" }, { status: 400 });
        if (assignment.status === "DRAFT")
            return NextResponse.json({ message: "Cannot add time logs to a Draft assignment. Activate the assignment first." }, { status: 400 });

        const logDateStr = toLocalDateStr(data.date);
        const normalizedDate = `${logDateStr} 00:00:00`;
        const assignmentStartStr = toLocalDateStr(assignment.startDate);
        const assignmentEndStr = toLocalDateStr(assignment.endDate);

        if (logDateStr < assignmentStartStr || logDateStr > assignmentEndStr) {
            return NextResponse.json({
                message: `Date ${logDateStr} is outside the assignment's date range (${assignmentStartStr} – ${assignmentEndStr}). Please select a date within the assignment period.`
            }, { status: 400 });
        }

        // Fetch selected block
        const [blockRows] = await dbTenant(
            `SELECT * FROM \`assignment_blocks\` WHERE id = ? AND assignmentId = ? LIMIT 1`,
            [data.assignmentBlockId, data.assignmentId]
        );
        const block = blockRows?.[0];
        if (!block)
            return NextResponse.json({ message: "Assignment block not found" }, { status: 400 });

        const blockType = block.blockType || "VEHICLE";

        // A Bundle Package ("detour") parent block is only a container: its child blocks carry the
        // resources and log themselves. A log on the parent would be an orphan, unbillable DTL.
        if (blockType === "DETOUR") {
            return NextResponse.json({ message: "A Bundle Package block cannot take time logs itself. Add the log to one of its resource blocks instead." }, { status: 400 });
        }

        // Validate that log date falls within the block's specific date range
        const blockStartStr = toLocalDateStr(block.startDate);
        const blockEndStr = toLocalDateStr(block.endDate);

        if (logDateStr < blockStartStr || logDateStr > blockEndStr) {
            return NextResponse.json({
                message: `Date ${logDateStr} is outside the selected block's date range (${blockStartStr} – ${blockEndStr}).`
            }, { status: 400 });
        }

        // Period lock: a day already frozen in an approved/invoiced timesheet can't take a new manual log.
        const periodLock = await findBlockingTimesheet({
            isInternal: assignment.isInternal,
            customerId: assignment.customerId ?? null,
            projectId: assignment.projectId ?? null,
            assignmentId: assignment.id,
            date: logDateStr,
        });
        if (periodLock) {
            return NextResponse.json({
                message: `Cannot add a time log on ${logDateStr} — that day is part of ${periodLock.status === "INVOICED" ? "an invoiced" : "an approved"} timesheet (${periodLock.timesheetCode}).`
            }, { status: 403 });
        }

        // Duplicate prevention — check by assignmentBlockId and date
        const [existingByBlockDate] = await dbTenant(
            `SELECT id, autoGenerated FROM \`daily_time_logs\`
             WHERE assignmentBlockId = ? AND DATE(date) = ? LIMIT 1`,
            [data.assignmentBlockId, logDateStr]
        );
        if (existingByBlockDate?.[0]) {
            const existing = existingByBlockDate[0];
            const kind = existing.autoGenerated ? "auto-generated" : "manual";
            return NextResponse.json({
                message: `A ${kind} time log already exists for this resource block on this date. You can edit it instead.`,
                existingLogId: existing.id,
                shouldRedirect: true
            }, { status: 409 });
        }

        // A manual entry inherits the block's shift pattern by default (mirrors what
        // auto-generation would have produced), but can override or set it explicitly —
        // e.g. a one-off night shift on a block that was never configured as timed, or a
        // corrected start time for a day the shift actually started late.
        // Person-mode labour behaves like an operator (hours + shifts); the mode comes from the
        // labour ROW (snapshot), never the live global setting.
        let labourRow = null;
        if (blockType === "LABOUR" && block.labourTypeId) {
            const [lr] = await dbTenant(
                `SELECT labourType, costPerDay, hourlyRate, labourMode FROM \`labours\` WHERE id = ? LIMIT 1`,
                [block.labourTypeId]
            );
            labourRow = lr?.[0] ?? null;
        }
        const labourMode = blockType === "LABOUR" ? (labourRow?.labourMode === "PERSON" ? "PERSON" : "QUANTITY") : null;
        const isPersonLabour = labourMode === "PERSON";

        if (data.isTimedShift && (blockType === "MATERIAL" || (blockType === "LABOUR" && !isPersonLabour))) {
            return NextResponse.json({ message: "Timed shifts don't apply to material/labour entries." }, { status: 400 });
        }
        const isTimedShift = data.isTimedShift !== undefined ? !!data.isTimedShift : !!block.isTimedShift;
        const shiftTimeStr = data.shiftStartTime || block.shiftStartTime || null;
        if (isTimedShift && !isValidShiftTimeString(shiftTimeStr)) {
            return NextResponse.json({ message: "A valid shift start time (HH:MM) is required for a timed shift." }, { status: 400 });
        }
        const shiftStartAt = isTimedShift ? computeShiftStartAt(logDateStr, shiftTimeStr) : null;

        let vehicleId = null, operatorId = null, materialId = null, labourTypeId = null;
        let workType = data.workType || block.workType || (isTimedShift ? "Shift" : "Full Day");
        let quantity = null;
        let workedHours = 0;
        let regularHours = 0, overtimeHours = 0, holidayHours = 0;
        let operatorRegularHours = null, operatorOvertimeHours = null, operatorHolidayHours = null, operatorIsHolidayFlag = null;
        let resourceNameSnapshot = null;
        let rateSnapshot = null;
        let rentTypeSnapshot = null; // unit of rateSnapshot (VEHICLE rows)
        let operatorRateSnapshot = null;

        if (blockType === "VEHICLE") {
            vehicleId = block.vehicleId || null;
            operatorId = block.withOperator ? (block.operatorId || null) : null;
            workedHours = data.workedHours;
            if (vehicleId) {
                const [vRows] = await dbTenant(
                    `SELECT regNo, baseRentAmount, baseRentType FROM \`vehicles\` WHERE id = ? LIMIT 1`,
                    [vehicleId]
                );
                resourceNameSnapshot = vRows?.[0]?.regNo ?? null;
                rateSnapshot = vRows?.[0]?.baseRentAmount ?? null;
                rentTypeSnapshot = rateSnapshot != null ? (vRows?.[0]?.baseRentType ?? null) : null;
            }
            if (operatorId) {
                const [oRows] = await dbTenant(
                    `SELECT hourlyRate FROM \`operators\` WHERE id = ? LIMIT 1`,
                    [operatorId]
                );
                operatorRateSnapshot = oRows?.[0]?.hourlyRate ?? null;
            }
        } else if (blockType === "OPERATOR") {
            operatorId = block.operatorId || null;
            workedHours = data.workedHours;
            if (operatorId) {
                const [oRows] = await dbTenant(
                    `SELECT name, hourlyRate FROM \`operators\` WHERE id = ? LIMIT 1`,
                    [operatorId]
                );
                resourceNameSnapshot = oRows?.[0]?.name ?? null;
                rateSnapshot = oRows?.[0]?.hourlyRate ?? null;
            }
        } else if (blockType === "MATERIAL") {
            materialId = block.materialId || null;
            quantity = data.quantity ?? block.quantity ?? 1;
            workType = "Material";
            if (materialId) {
                const [mRows] = await dbTenant(
                    `SELECT name, costPerDay FROM \`materials\` WHERE id = ? LIMIT 1`,
                    [materialId]
                );
                resourceNameSnapshot = mRows?.[0]?.name ?? null;
                rateSnapshot = mRows?.[0]?.costPerDay ?? null;
            }
        } else if (blockType === "LABOUR") {
            labourTypeId = block.labourTypeId || null;
            resourceNameSnapshot = labourRow?.labourType ?? null;
            if (isPersonLabour) {
                quantity = 1;
                workedHours = data.workedHours;
                rateSnapshot = labourRow?.hourlyRate ?? null;
                workType = isTimedShift ? "Shift" : "Labour";
            } else {
                quantity = data.quantity ?? block.quantity ?? 1;
                workType = "Labour";
                rateSnapshot = labourRow?.costPerDay ?? null;
            }
        }

        if ((blockType === "MATERIAL" || (blockType === "LABOUR" && !isPersonLabour)) && !(Number(quantity) > 0)) {
            return NextResponse.json({ message: "Quantity must be greater than 0." }, { status: 400 });
        }

        // Company settings drive weekend detection and how a weekend day is billed (same as the auto generator).
        const [csRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
        const company = csRows?.[0] || {};
        const isWeekendFlag = !!(data.isWeekend || isWeekendDate(logDateStr, company.weekendDays));

        if (blockType === "VEHICLE" || blockType === "OPERATOR" || isPersonLabour) {
            if (workedHours > 24)
                return NextResponse.json({ message: "Worked hours cannot exceed 24" }, { status: 400 });

            const needsOtLimit = blockType !== "VEHICLE" || operatorId;
            let overtimeStartsAfter = null;
            if (needsOtLimit) {
                let projLimits = {};
                if (assignment.projectId) {
                    const [[proj]] = await dbTenant("SELECT fullDayHours, overtimeStartsAfter FROM `projects` WHERE id = ? LIMIT 1", [assignment.projectId]);
                    if (proj) projLimits = { projectFullDayHours: proj.fullDayHours, projectOvertimeStartsAfter: proj.overtimeStartsAfter };
                }
                ({ otLimit: overtimeStartsAfter } = resolveDayHourLimits({
                    ...projLimits,
                    globalFullDayHours: Number(company.fullDayHours || 8),
                    globalOvertimeStartsAfter: company.overtimeStartsAfter,
                }));
            }

            // Same treatment as the auto generator: a ticked holiday wins, a weekend day follows the
            // company weekendTreatedAs setting (not always overtime), via the shared split.
            const treatment = manualDayTreatment({ isWeekend: isWeekendFlag, isHoliday: data.isHoliday }, company.weekendTreatedAs);

            if (blockType === "VEHICLE") {
                // VEHICLE: weekday and weekend/holiday behave identically — no overtime, just
                // worked hours x rate. Mirrors the auto-generator's rule (never carry
                // overtime/holiday hours for a VEHICLE block).
                regularHours = workedHours;

                // A riding operator, however, DOES accrue real OT/holiday — store their split
                // separately since the vehicle's own columns above stay flat.
                if (operatorId) {
                    const opSplit = splitOperatorHours(workedHours, { ...treatment, otLimit: overtimeStartsAfter });
                    operatorRegularHours = opSplit.regularHours;
                    operatorOvertimeHours = opSplit.overtimeHours;
                    operatorHolidayHours = opSplit.holidayHours;
                    operatorIsHolidayFlag = opSplit.isHolidayFlag;
                }
            } else if (isPersonLabour) {
                const { labourOtEnabled } = await getLabourSettingsStrict();
                const split = splitLabourHours(workedHours, { ...treatment, otLimit: overtimeStartsAfter }, labourOtEnabled);
                regularHours = split.regularHours;
                overtimeHours = split.overtimeHours;
                holidayHours = split.holidayHours;
            } else {
                const opSplit = splitOperatorHours(workedHours, { ...treatment, otLimit: overtimeStartsAfter });
                regularHours = opSplit.regularHours;
                overtimeHours = opSplit.overtimeHours;
                holidayHours = opSplit.holidayHours;
            }
        }

        if (isTimedShift) {
            const intervalEnd = computeShiftEndAt(shiftStartAt, workedHours);
            const conflict = await checkTimeLogShiftConflict({
                vehicleId, operatorId,
                labourId: isPersonLabour ? labourTypeId : null,
                dateStr: logDateStr,
                intervalStart: shiftStartAt,
                intervalEnd,
            });
            if (conflict.conflict) {
                const other = conflict.conflictingLog;
                const otherLabel = other.isTimedShift && other.shiftStartAt
                    ? `a shift ${formatShiftLabel(other.shiftStartAt, other.workedHours)}`
                    : `a full-day entry on ${toLocalDateStr(other.date)}`;
                return NextResponse.json({
                    message: `This would overlap with another ${conflict.resourceType} booking — ${other.resourceNameSnapshot || `log #${other.id}`} has ${otherLabel}. Adjust the time or resolve the other entry first.`,
                    conflict: {
                        logId: other.id,
                        assignmentId: other.assignmentId,
                        assignmentBlockId: other.assignmentBlockId,
                        blockPosition: other.blockPosition,
                        assignmentCode: other.assignmentCode,
                        project: other.projectName || "N/A",
                        customer: other.companyName || "Internal",
                    },
                }, { status: 409 });
            }

            // Also check against other blocks' PLANNED patterns for the adjacent day(s) —
            // catches a conflict with a booking that hasn't auto-generated its log yet.
            const futureConflict = await checkFutureBlockShiftConflict({
                excludeBlockId: data.assignmentBlockId,
                vehicleId, operatorId,
                labourId: isPersonLabour ? labourTypeId : null,
                dateStr: logDateStr,
                intervalStart: shiftStartAt,
                intervalEnd,
            });
            if (futureConflict.conflict) {
                const fb = futureConflict.block;
                return NextResponse.json({
                    message: `This would overlap with a planned ${futureConflict.resourceType} booking on ${futureConflict.date} that hasn't generated its time log yet. Adjust the time or resolve the other booking first.`,
                    conflict: {
                        assignmentId: fb.assignmentId,
                        assignmentBlockId: fb.id,
                        blockPosition: fb.blockPosition,
                        assignmentCode: fb.assignmentCode,
                        project: fb.projectName || "N/A",
                        customer: fb.companyName || "Internal",
                    },
                }, { status: 409 });
            }
        }

        const [result] = await dbTenant(
            `INSERT INTO \`daily_time_logs\` (
                date, assignmentId, assignmentBlockId, customerId, projectId,
                blockType, isBillable, isInternal,
                vehicleId, operatorId, materialId, labourTypeId,
                workType, quantity,
                workedHours, regularHours, overtimeHours, holidayHours,
                operatorRegularHours, operatorOvertimeHours, operatorHolidayHours, operatorIsHoliday,
                isWeekend, isHoliday, autoGenerated,
                resourceNameSnapshot, rateSnapshot, operatorRateSnapshot, detourBlockId,
                isTimedShift, shiftStartAt, labourMode, rentTypeSnapshot,
                remarks, createdAt, updatedAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
            [
                normalizedDate, data.assignmentId, data.assignmentBlockId,
                assignment.customerId || null, assignment.projectId || null,
                blockType, block.isBillable ?? 1, assignment.isInternal ? 1 : 0,
                vehicleId, operatorId, materialId, labourTypeId,
                workType, quantity,
                workedHours, regularHours, overtimeHours, holidayHours,
                operatorRegularHours, operatorOvertimeHours, operatorHolidayHours, operatorIsHolidayFlag,
                isWeekendFlag ? 1 : 0, data.isHoliday ? 1 : 0,
                resourceNameSnapshot, rateSnapshot, operatorRateSnapshot, block.detourBlockId ?? null,
                isTimedShift ? 1 : 0, shiftStartAt, labourMode, rentTypeSnapshot,
                data.remarks || null,
            ]
        );
        const newId = result.insertId;
        await logActivity("DAILYTIMELOG", newId, "CREATE", `Manual time log created for ${toLocalDateStr(data.date)} - Block ID: ${data.assignmentBlockId} (${blockType})`);
        const [rows] = await dbTenant(`SELECT * FROM \`daily_time_logs\` WHERE id = ? LIMIT 1`, [newId]);
        return NextResponse.json(rows?.[0] || { id: newId }, { status: 201 });
    } catch (error) {
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        if (error?.code === "ER_DUP_ENTRY" || error?.errno === 1062) {
            // Double-click / racing request: the (block, date) unique key caught the second insert.
            return NextResponse.json({ message: "A time log already exists for this resource block on this date. You can edit it instead.", shouldRedirect: true }, { status: 409 });
        }
        console.error("Error creating time log:", error);
        return NextResponse.json({ message: "Error creating time log" }, { status: 500 });
    }
}

export async function DELETE(request) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canDelete = await verifySessionPermission(session, "Daily Time Logs", "Delete");
    if (!canDelete)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    try {
        const { ids } = await request.json();
        if (!ids || !Array.isArray(ids) || ids.length === 0) {
            return NextResponse.json({ message: "No IDs provided" }, { status: 400 });
        }

        const placeholders = ids.map(() => "?").join(",");
        const [logsToDelete] = await dbTenant(`SELECT * FROM \`daily_time_logs\` WHERE id IN (${placeholders})`, ids);
        for (const log of logsToDelete) {
            const blockingTimesheet = await findBlockingTimesheet(log, { anyStatus: true });
            if (blockingTimesheet) {
                return NextResponse.json(
                    { message: `Cannot delete — one or more selected logs are part of ${describeBlockingTimesheet(blockingTimesheet)}. Deselect it (or delete that timesheet first) and try again.` },
                    { status: 403 }
                );
            }
        }

        await withTenantTransaction(async (tx) => {
            await tx.execute(`DELETE FROM \`daily_time_logs\` WHERE id IN (${placeholders})`, ids);
            for (const id of ids) {
                await logActivity("DAILYTIMELOG", id, "DELETE", `Bulk deleted time log ID: ${id}`);
            }
        });

        return NextResponse.json({ message: `${ids.length} time logs deleted successfully` });
    } catch (error) {
        console.error("Error bulk deleting time logs:", error);
        return NextResponse.json({ message: "Error deleting time logs" }, { status: 500 });
    }
}

