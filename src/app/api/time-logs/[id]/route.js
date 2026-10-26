import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { z } from "zod";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { toLocalDateStr } from "@/app/lib/date-utils";
import { findBlockingTimesheet, describeBlockingTimesheet } from "@/app/lib/timesheet-helpers";
import { isDateWithinRange } from "@/app/lib/booking-guards";
import { computeShiftStartAt, computeShiftEndAt, formatShiftLabel, isValidShiftTimeString } from "@/app/lib/shift-utils";
import { ensureDailyTimeLogColumns } from "@/app/lib/daily-time-log-columns";
import { ensureAssignmentBlockShiftColumns } from "@/app/lib/assignment-block-columns";
import { checkTimeLogShiftConflict, checkFutureBlockShiftConflict } from "@/app/lib/availability";
import { splitOperatorHours, splitLabourHours, resolveDayHourLimits, manualDayTreatment, isWeekendDate } from "@/app/lib/hour-split";
import { getLabourSettingsStrict } from "@/app/lib/labour-mode";
import { zodErrorBody } from "@/app/lib/zod-response";

const timeLogUpdateSchema = z.object({
    date: z.coerce.date().optional(),
    workType: z.string().min(1).optional(),
    workedHours: z.coerce.number().min(0).max(24).optional(),
    quantity: z.coerce.number().min(0).optional().nullable(),
    isWeekend: z.coerce.boolean().optional(),
    isHoliday: z.coerce.boolean().optional(),
    // Independent, per-log override of the shift state — see the matching comment in
    // api/time-logs/route.js POST for why this doesn't just mirror the block.
    isTimedShift: z.coerce.boolean().optional(),
    shiftStartTime: z.string().nullable().optional(),
    remarks: z.string().optional().nullable(),
});

export async function GET(request, { params }) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await verifySessionPermission(session, "Daily Time Logs", "View");
    if (!canView)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt((await params).id);
    await ensureDailyTimeLogColumns();
    const [rows] = await dbTenant(`
        SELECT dtl.*,
               a.assignmentCode,
               c.companyName as customer_companyName,
               p.name as project_name,
               v.regNo as vehicle_regNo,
               vb.name as vehicle_brand_name,
               vm.name as vehicle_model_name,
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
        LEFT JOIN \`operators\` o ON o.id = dtl.operatorId
        LEFT JOIN \`materials\` mat ON mat.id = dtl.materialId
        LEFT JOIN \`labours\` lab ON lab.id = dtl.labourTypeId
        WHERE dtl.id = ? LIMIT 1
    `, [id]);

    if (!rows || rows.length === 0)
        return NextResponse.json({ message: "Time log not found" }, { status: 404 });

    const row = rows[0];
    return NextResponse.json({
        ...row,
        assignment: { assignmentCode: row.assignmentCode },
        customer: { companyName: row.customer_companyName },
        project: row.projectId ? { name: row.project_name } : null,
        vehicle: row.vehicle_regNo ? { regNo: row.vehicle_regNo, brand: { name: row.vehicle_brand_name }, model: { name: row.vehicle_model_name } } : null,
        operator: row.operatorId ? { name: row.operator_name } : null,
        material: row.material_name ? { name: row.material_name } : null,
        labour: row.labour_type_name ? { labourType: row.labour_type_name } : null,
    });
}

export async function PUT(request, { params }) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canEdit = await verifySessionPermission(session, "Daily Time Logs", "Edit");
    if (!canEdit)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt((await params).id);
    try {
        await ensureDailyTimeLogColumns();
        await ensureAssignmentBlockShiftColumns();
        const body = await request.json();
        const data = timeLogUpdateSchema.parse(body);

        // Fetch existing log
        const [existing] = await dbTenant(`
            SELECT dtl.*, b.blockType as block_blockType, b.shiftStartTime as block_shiftStartTime,
                   b.startDate as block_startDate, b.endDate as block_endDate
            FROM \`daily_time_logs\` dtl
            LEFT JOIN \`assignment_blocks\` b ON b.id = dtl.assignmentBlockId
            WHERE dtl.id = ? LIMIT 1
        `, [id]);
        if (!existing || existing.length === 0)
            return NextResponse.json({ message: "Time log not found" }, { status: 404 });
        const existingLog = existing[0];

        const blockingTimesheet = await findBlockingTimesheet(existingLog);
        if (blockingTimesheet) {
            return NextResponse.json(
                { message: `Cannot edit — this log is part of ${blockingTimesheet.status === "INVOICED" ? "an invoiced" : "an approved"} timesheet (${blockingTimesheet.timesheetCode}).` },
                { status: 403 }
            );
        }

        // Moving a log to another day: the target day must stay inside the log's own block range,
        // must not land in an approved/invoiced timesheet period (the source-day lock above only
        // covers where it is today), and must not collide with the block's log for that day.
        if (data.date !== undefined && toLocalDateStr(data.date) !== toLocalDateStr(existingLog.date)) {
            const targetDateStr = toLocalDateStr(data.date);
            if (existingLog.block_startDate && existingLog.block_endDate) {
                const bStart = toLocalDateStr(existingLog.block_startDate);
                const bEnd = toLocalDateStr(existingLog.block_endDate);
                if (!isDateWithinRange(targetDateStr, bStart, bEnd)) {
                    return NextResponse.json(
                        { message: `Date ${targetDateStr} is outside this log's block date range (${bStart} – ${bEnd}).` },
                        { status: 400 }
                    );
                }
            }
            const targetLock = await findBlockingTimesheet({ ...existingLog, date: targetDateStr });
            if (targetLock) {
                return NextResponse.json(
                    { message: `Cannot move to ${targetDateStr} — that day is part of ${targetLock.status === "INVOICED" ? "an invoiced" : "an approved"} timesheet (${targetLock.timesheetCode}).` },
                    { status: 403 }
                );
            }
            if (existingLog.assignmentBlockId) {
                const [dupRows] = await dbTenant(
                    `SELECT id FROM \`daily_time_logs\` WHERE assignmentBlockId = ? AND DATE(date) = ? AND id != ? LIMIT 1`,
                    [existingLog.assignmentBlockId, targetDateStr, id]
                );
                if (dupRows?.[0]) {
                    return NextResponse.json(
                        { message: `A time log already exists for this block on ${targetDateStr}. Edit that one instead.` },
                        { status: 409 }
                    );
                }
            }
        }

        const blockType = existingLog.blockType || existingLog.block_blockType || "VEHICLE";
        // Person-mode labour (decided by the log's own snapshot, not the live setting) is hours-based like an operator.
        const isPersonLabour = blockType === "LABOUR" && existingLog.labourMode === "PERSON";
        const isQtyBased = blockType === "MATERIAL" || (blockType === "LABOUR" && !isPersonLabour);

        let worked = existingLog.workedHours;
        let regularHours = existingLog.regularHours;
        let overtimeHours = existingLog.overtimeHours;
        let holidayHours = existingLog.holidayHours;
        let operatorRegularHours = existingLog.operatorRegularHours;
        let operatorOvertimeHours = existingLog.operatorOvertimeHours;
        let operatorHolidayHours = existingLog.operatorHolidayHours;
        let operatorIsHolidayFlag = existingLog.operatorIsHoliday;
        let operatorHoursChanged = false;
        const dateMoved = data.date !== undefined && toLocalDateStr(data.date) !== toLocalDateStr(existingLog.date);
        const newDateStr = data.date !== undefined ? toLocalDateStr(data.date) : null;
        const needsHourRecalc = !isQtyBased && (data.workedHours !== undefined || data.isWeekend !== undefined || data.isHoliday !== undefined);
        let newIsWeekend = !!existingLog.isWeekend;
        let hoursChanged = false;
        let recalculated = false;

        if (!isQtyBased) {
            worked = data.workedHours ?? existingLog.workedHours;
            if (worked > 24)
                return NextResponse.json({ message: "Worked hours cannot exceed 24" }, { status: 400 });

            const isHoliday = data.isHoliday !== undefined ? data.isHoliday : !!existingLog.isHoliday;
            const needsCompany = needsHourRecalc || dateMoved;
            const [csRows] = needsCompany ? await dbTenant("SELECT * FROM `company_settings` LIMIT 1") : [[]];
            const company = csRows?.[0] || {};
            // Moving the log to another day refreshes isWeekend from the company weekend days
            // (unless the caller states it explicitly).
            const isWeekend = data.isWeekend !== undefined ? data.isWeekend
                : (dateMoved ? isWeekendDate(newDateStr, company.weekendDays) : !!existingLog.isWeekend);
            newIsWeekend = isWeekend;

            // Recalculate the hour breakdown only when workedHours, the date, isWeekend or isHoliday
            // actually DIFFER from the stored row: a remarks-only save (the edit form re-sends every
            // field) must never touch stored hour buckets.
            const hoursDiffer = data.workedHours !== undefined && Number(data.workedHours) !== Number(existingLog.workedHours);
            const weekendDiffers = isWeekend !== !!existingLog.isWeekend;
            const holidayDiffers = data.isHoliday !== undefined && !!data.isHoliday !== !!existingLog.isHoliday;
            hoursChanged = hoursDiffer;
            if (hoursDiffer || weekendDiffers || holidayDiffers || dateMoved) {
                recalculated = true;
                // Same treatment as the auto generator: a ticked holiday wins, a weekend day follows
                // the company weekendTreatedAs (not always overtime), mapped onto the shared split.
                const treatment = manualDayTreatment({ isWeekend, isHoliday }, company.weekendTreatedAs);
                const needsOtLimit = blockType !== "VEHICLE" || existingLog.operatorId;
                let otLimit = null;
                if (needsOtLimit) {
                    let projLimits = {};
                    if (existingLog.projectId) {
                        const [[proj]] = await dbTenant("SELECT fullDayHours, overtimeStartsAfter FROM `projects` WHERE id = ? LIMIT 1", [existingLog.projectId]);
                        if (proj) projLimits = { projectFullDayHours: proj.fullDayHours, projectOvertimeStartsAfter: proj.overtimeStartsAfter };
                    }
                    ({ otLimit } = resolveDayHourLimits({
                        ...projLimits,
                        globalFullDayHours: Number(company.fullDayHours || 8),
                        globalOvertimeStartsAfter: company.overtimeStartsAfter,
                    }));
                }

                if (blockType === "VEHICLE") {
                    // VEHICLE: weekday and weekend/holiday behave identically — no overtime, just
                    // worked hours x rate. Mirrors the auto-generator's rule (never carry
                    // overtime/holiday hours for a VEHICLE block).
                    regularHours = worked; overtimeHours = 0; holidayHours = 0;

                    // A riding operator, however, DOES accrue real OT/holiday — store their
                    // split separately since the vehicle's own columns above stay flat.
                    if (existingLog.operatorId) {
                        const opSplit = splitOperatorHours(worked, { ...treatment, otLimit });
                        operatorRegularHours = opSplit.regularHours;
                        operatorOvertimeHours = opSplit.overtimeHours;
                        operatorHolidayHours = opSplit.holidayHours;
                        operatorIsHolidayFlag = opSplit.isHolidayFlag;
                        operatorHoursChanged = true;
                    }
                } else if (isPersonLabour) {
                    const { labourOtEnabled } = await getLabourSettingsStrict();
                    const split = splitLabourHours(worked, { ...treatment, otLimit }, labourOtEnabled);
                    regularHours = split.regularHours;
                    overtimeHours = split.overtimeHours;
                    holidayHours = split.holidayHours;
                } else {
                    const opSplit = splitOperatorHours(worked, { ...treatment, otLimit });
                    regularHours = opSplit.regularHours;
                    overtimeHours = opSplit.overtimeHours;
                    holidayHours = opSplit.holidayHours;
                }
            }
        }

        const fields = [];
        const values = [];
        const dateChanged = dateMoved; // a re-sent, unchanged date is not a change
        if (dateChanged) {
            fields.push("date = ?");
            values.push(`${newDateStr} 00:00:00`);
        }

        // Timed-shift state combines the log's date, time-of-day, and duration, so any of
        // date/isTimedShift/shiftStartTime/workedHours changing means recomputing the real
        // interval and re-checking it for overlap. A manual entry can override or set this
        // independent of the underlying block — e.g. a one-off night shift on a block never
        // configured as timed, or a corrected start time for a day the shift started late.
        const shiftFieldsChanged = data.isTimedShift !== undefined || data.shiftStartTime !== undefined;
        const durationChanged = hoursChanged;
        if (!isQtyBased && (dateChanged || shiftFieldsChanged || durationChanged)) {
            const newIsTimedShift = data.isTimedShift !== undefined ? !!data.isTimedShift : !!existingLog.isTimedShift;
            const effectiveDateStr = newDateStr || toLocalDateStr(existingLog.date);
            let shiftStartAtValue = null;

            if (newIsTimedShift) {
                let timeStr = data.shiftStartTime;
                if (!timeStr && existingLog.shiftStartAt) {
                    const d = new Date(existingLog.shiftStartAt);
                    timeStr = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
                }
                if (!timeStr) timeStr = existingLog.block_shiftStartTime;
                if (!isValidShiftTimeString(timeStr)) {
                    return NextResponse.json({ message: "A valid shift start time (HH:MM) is required for a timed shift." }, { status: 400 });
                }
                shiftStartAtValue = computeShiftStartAt(effectiveDateStr, timeStr);

                // Only a (still-)timed shift has a real sub-day interval worth checking for
                // overlap — a legacy full-day log's conflicts are already caught at
                // assignment-creation time by the block-level availability check, and toggling
                // a shift OFF only shrinks its footprint, never something a new check should block.
                const intervalEnd = computeShiftEndAt(shiftStartAtValue, worked);
                const conflict = await checkTimeLogShiftConflict({
                    excludeLogId: id,
                    vehicleId: existingLog.vehicleId,
                    operatorId: existingLog.operatorId,
                    labourId: isPersonLabour ? existingLog.labourTypeId : null,
                    dateStr: effectiveDateStr,
                    intervalStart: shiftStartAtValue,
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
                // e.g. tomorrow's vehicle block hasn't auto-generated its log yet, so it isn't
                // visible to the check above, but this shift would still collide with it once
                // it does.
                const futureConflict = await checkFutureBlockShiftConflict({
                    excludeBlockId: existingLog.assignmentBlockId,
                    vehicleId: existingLog.vehicleId,
                    operatorId: existingLog.operatorId,
                    labourId: isPersonLabour ? existingLog.labourTypeId : null,
                    dateStr: effectiveDateStr,
                    intervalStart: shiftStartAtValue,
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

            fields.push("isTimedShift = ?", "shiftStartAt = ?");
            values.push(newIsTimedShift ? 1 : 0, shiftStartAtValue);
        }

        if (data.workType !== undefined) { fields.push("workType = ?"); values.push(data.workType); }
        
        if (isQtyBased) {
            if (data.quantity !== undefined) {
                if (!(Number(data.quantity) > 0)) return NextResponse.json({ message: "Quantity must be greater than 0." }, { status: 400 });
                fields.push("quantity = ?"); values.push(data.quantity);
            }
        } else {
            if (hoursChanged) {
                fields.push("workedHours = ?", "regularHours = ?", "overtimeHours = ?", "holidayHours = ?");
                values.push(worked, regularHours, overtimeHours, holidayHours);
            } else if (recalculated) {
                fields.push("regularHours = ?", "overtimeHours = ?", "holidayHours = ?");
                values.push(regularHours, overtimeHours, holidayHours);
            }
            if (newIsWeekend !== !!existingLog.isWeekend) { fields.push("isWeekend = ?"); values.push(newIsWeekend ? 1 : 0); }
            if (data.isHoliday !== undefined && !!data.isHoliday !== !!existingLog.isHoliday) { fields.push("isHoliday = ?"); values.push(data.isHoliday ? 1 : 0); }
            if (operatorHoursChanged) {
                fields.push("operatorRegularHours = ?", "operatorOvertimeHours = ?", "operatorHolidayHours = ?", "operatorIsHoliday = ?");
                values.push(operatorRegularHours, operatorOvertimeHours, operatorHolidayHours, operatorIsHolidayFlag);
            }
        }
        
        if (data.remarks !== undefined) { fields.push("remarks = ?"); values.push(data.remarks); }
        // Once manually edited, lock it from auto-generation overrides
        if (existingLog.autoGenerated) {
            fields.push("autoGenerated = 0");
        }
        fields.push("updatedAt = NOW()");

        await dbTenant(`UPDATE \`daily_time_logs\` SET ${fields.join(", ")} WHERE id = ?`, [...values, id]);

        const [updRows] = await dbTenant(`SELECT * FROM \`daily_time_logs\` WHERE id = ? LIMIT 1`, [id]);
        const updatedLog = updRows[0];

        await logActivity("DAILYTIMELOG", id, "UPDATE", `Time log updated for date ${toLocalDateStr(updatedLog.date)}`);
        return NextResponse.json(updatedLog);
    } catch (error) {
        console.error("Error updating time log:", error);
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        return NextResponse.json({ message: "Error updating time log" }, { status: 500 });
    }
}

export async function DELETE(request, { params }) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canDelete = await verifySessionPermission(session, "Daily Time Logs", "Delete");
    if (!canDelete)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt((await params).id);
    try {
        const [existing] = await dbTenant(`SELECT * FROM \`daily_time_logs\` WHERE id = ? LIMIT 1`, [id]);
        if (!existing || existing.length === 0)
            return NextResponse.json({ message: "Time log not found" }, { status: 404 });

        const blockingTimesheet = await findBlockingTimesheet(existing[0], { anyStatus: true });
        if (blockingTimesheet) {
            return NextResponse.json(
                { message: `Cannot delete — this log is part of ${describeBlockingTimesheet(blockingTimesheet)}. Delete that timesheet first.` },
                { status: 403 }
            );
        }

        await dbTenant(`DELETE FROM \`daily_time_logs\` WHERE id = ?`, [id]);
        await logActivity("DAILYTIMELOG", id, "DELETE", `Time log deleted ID: ${id}`);
        return NextResponse.json({ message: "Time log deleted successfully" });
    } catch (error) {
        console.error("Error deleting time log:", error);
        return NextResponse.json({ message: "Error deleting time log" }, { status: 500 });
    }
}
