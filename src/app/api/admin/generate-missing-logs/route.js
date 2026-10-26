import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { logActivity } from "@/app/lib/logger";
import { verifySessionPermission } from "@/app/lib/permissions";
import { ensureDailyTimeLogColumns } from "@/app/lib/daily-time-log-columns";
import { format, min, startOfDay, addDays } from "date-fns";
import { computeShiftStartAt, computeShiftEndAt } from "@/app/lib/shift-utils";
import { checkTimeLogShiftConflict } from "@/app/lib/availability";
import { splitOperatorHours, splitLabourHours, resolveDayHourLimits, clampWorkedHours } from "@/app/lib/hour-split";
import { getLabourSettingsStrict } from "@/app/lib/labour-mode";
import { timesheetCoversAssignmentSql } from "@/app/lib/timesheet-helpers";

export async function POST(request) {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

    const canEdit = await verifySessionPermission(session, "Settings", "Edit");
    if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    try {
        await ensureDailyTimeLogColumns();

        const body = await request.json();
        let ids = [];
        if (body.assignmentIds && Array.isArray(body.assignmentIds)) {
            ids = body.assignmentIds.map(id => parseInt(id));
        } else if (body.assignmentId) {
            ids = [parseInt(body.assignmentId)];
        }

        if (ids.length === 0) {
            return NextResponse.json({ message: "Missing assignmentId or assignmentIds" }, { status: 400 });
        }

        const [companyRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
        const companySettings = companyRows?.[0] || {};
        
        const [assignSettingsRows] = await dbTenant("SELECT * FROM `assignment_settings` LIMIT 1");
        const assignmentSettings = assignSettingsRows?.[0] || {};

        const globalFullDayHours = Number(companySettings.fullDayHours || 8);
        const overtimeStartsAfter = Number(companySettings.overtimeStartsAfter ?? globalFullDayHours);
        const weekendTreatedAs = companySettings.weekendTreatedAs || "OVERTIME";
        const weekendDays = companySettings.weekendDays || [];

        const { labourOtEnabled } = await getLabourSettingsStrict();

        let totalCreated = 0;
        let totalSkipped = 0;
        let totalConflicted = 0;
        let processedCount = 0;

        await withTenantTransaction(async (tx) => {
            // Batch-fetch every assignment and its blocks up front instead of one SELECT per id
            // inside the loop — ids.length can be the entire "backfill everything" selection.
            const idPlaceholders = ids.map(() => "?").join(",");
            const [allAssignments] = await tx.execute(`SELECT * FROM \`assignments\` WHERE id IN (${idPlaceholders})`, ids);
            const assignmentById = new Map(allAssignments.map((a) => [a.id, a]));

            const [allBlocks] = await tx.execute(`SELECT * FROM \`assignment_blocks\` WHERE assignmentId IN (${idPlaceholders})`, ids);
            const blocksByAssignmentId = new Map();
            for (const b of allBlocks || []) {
                if (!blocksByAssignmentId.has(b.assignmentId)) blocksByAssignmentId.set(b.assignmentId, []);
                blocksByAssignmentId.get(b.assignmentId).push(b);
            }

            for (const id of ids) {
                const assignment = assignmentById.get(id);
                if (!assignment || assignment.status === "DRAFT") continue;

                const blocks = blocksByAssignmentId.get(id) || [];
                if (blocks.length === 0) continue;

                processedCount++;

                // Approved / invoiced timesheet periods for this assignment's scope are frozen:
                // never backfill a day inside one (the manual time-log POST enforces the same lock).
                const [lockedPeriods] = await tx.execute(
                    `SELECT DATE_FORMAT(t.periodStart, '%Y-%m-%d') AS startStr, DATE_FORMAT(t.periodEnd, '%Y-%m-%d') AS endStr
                     FROM \`timesheets\` t
                     WHERE t.isInternal = ? AND t.customerId <=> ? AND t.projectId <=> ?
                       AND ${timesheetCoversAssignmentSql("t", "?")}
                       AND (t.approvedAt IS NOT NULL OR t.status = 'INVOICED')`,
                    [assignment.isInternal ? 1 : 0, assignment.customerId ?? null, assignment.projectId ?? null, assignment.id]
                );
                const isLockedDay = (dateStr) => (lockedPeriods || []).some((p) => dateStr >= p.startStr && dateStr <= p.endStr);

                let fullDayLimit = globalFullDayHours;
                let otLimit = overtimeStartsAfter;

            if (assignment.projectId) {
                const [projRows] = await tx.execute(
                    "SELECT fullDayHours, overtimeStartsAfter FROM `projects` WHERE id = ? LIMIT 1",
                    [assignment.projectId]
                );
                const proj = projRows?.[0];
                if (proj) {
                    // Same as the generators: a project value <= 0 means "not set".
                    ({ fullDayLimit, otLimit } = resolveDayHourLimits({
                        projectFullDayHours: proj.fullDayHours,
                        projectOvertimeStartsAfter: proj.overtimeStartsAfter,
                        globalFullDayHours,
                        globalOvertimeStartsAfter: overtimeStartsAfter,
                    }));
                }
            }

            for (const block of blocks) {
                const blockType = block.blockType || "VEHICLE";

                // DETOUR parent blocks generate no DTLs — children handle their own
                if (blockType === "DETOUR") {
                    continue;
                }

                let enableAutoTimeLogs = block.enableAutoTimeLogs;
                let includeWeekendsForAutoLogs = block.includeWeekendsForAutoLogs;
                let plannedOvertimeHours = block.plannedOvertimeHours;
                // Detour child blocks don't carry their own shift pattern — they share the
                // parent detour block's, same as the other auto-time-log settings above.
                let isTimedShift = block.isTimedShift;
                let shiftStartTime = block.shiftStartTime;
                let shiftDurationHours = block.shiftDurationHours;

                if (block.detourBlockId) {
                    const [[parentBlock]] = await tx.execute(
                        `SELECT enableAutoTimeLogs, includeWeekendsForAutoLogs, plannedOvertimeHours,
                                isTimedShift, shiftStartTime, shiftDurationHours
                         FROM \`assignment_blocks\` WHERE id = ? LIMIT 1`,
                        [block.detourBlockId]
                    );
                    if (parentBlock) {
                        enableAutoTimeLogs = parentBlock.enableAutoTimeLogs;
                        includeWeekendsForAutoLogs = parentBlock.includeWeekendsForAutoLogs;
                        plannedOvertimeHours = parentBlock.plannedOvertimeHours;
                        isTimedShift = parentBlock.isTimedShift;
                        shiftStartTime = parentBlock.shiftStartTime;
                        shiftDurationHours = parentBlock.shiftDurationHours;
                    }
                }

                const today = startOfDay(new Date());
                let currentIterDate = startOfDay(new Date(block.startDate));
                const blockEndDate = startOfDay(new Date(block.endDate));
                const targetEndDate = min([today, blockEndDate]);

                // Fetch resource snapshot for the block
                let resourceNameSnapshot = null, rateSnapshot = null, operatorRateSnapshot = null;
                let labourMode = null; // snapshot of the labour row's mode (QUANTITY/PERSON)
                let rentTypeSnapshot = null; // unit (HOURLY/DAILY/MONTHLY) of a VEHICLE rateSnapshot
                if (blockType === "VEHICLE" && block.vehicleId) {
                    const [[vRow]] = await tx.execute("SELECT regNo, baseRentAmount, baseRentType FROM `vehicles` WHERE id = ? LIMIT 1", [block.vehicleId]);
                    resourceNameSnapshot = vRow?.regNo ?? null;
                    rateSnapshot = vRow?.baseRentAmount ?? null;
                    rentTypeSnapshot = rateSnapshot != null ? (vRow?.baseRentType ?? null) : null;
                    if (block.withOperator && block.operatorId) {
                        const [[opRow]] = await tx.execute("SELECT hourlyRate FROM `operators` WHERE id = ? LIMIT 1", [block.operatorId]);
                        operatorRateSnapshot = opRow?.hourlyRate ?? null;
                    }
                } else if (blockType === "OPERATOR" && block.operatorId) {
                    const [[oRow]] = await tx.execute("SELECT name, hourlyRate FROM `operators` WHERE id = ? LIMIT 1", [block.operatorId]);
                    resourceNameSnapshot = oRow?.name ?? null;
                    rateSnapshot = oRow?.hourlyRate ?? null;
                } else if (blockType === "MATERIAL" && block.materialId) {
                    const [[mRow]] = await tx.execute("SELECT name, costPerDay FROM `materials` WHERE id = ? LIMIT 1", [block.materialId]);
                    resourceNameSnapshot = mRow?.name ?? null;
                    rateSnapshot = mRow?.costPerDay ?? null;
                } else if (blockType === "LABOUR" && block.labourTypeId) {
                    const [[lRow]] = await tx.execute("SELECT labourType, costPerDay, hourlyRate, labourMode FROM `labours` WHERE id = ? LIMIT 1", [block.labourTypeId]);
                    resourceNameSnapshot = lRow?.labourType ?? null;
                    labourMode = lRow?.labourMode === "PERSON" ? "PERSON" : "QUANTITY";
                    rateSnapshot = labourMode === "PERSON" ? (lRow?.hourlyRate ?? null) : (lRow?.costPerDay ?? null);
                }
                const isPersonLabour = blockType === "LABOUR" && labourMode === "PERSON";

                while (currentIterDate <= targetEndDate) {
                    if (!enableAutoTimeLogs || block.status === 'STOPPED') {
                        totalSkipped++;
                        currentIterDate = addDays(currentIterDate, 1);
                        continue;
                    }

                    const [existing] = await tx.execute(
                        "SELECT id FROM `daily_time_logs` WHERE assignmentBlockId = ? AND DATE(date) = DATE(?) LIMIT 1",
                        [block.id, currentIterDate]
                    );
                    if (existing && existing.length > 0) {
                        totalSkipped++;
                        currentIterDate = addDays(currentIterDate, 1);
                        continue;
                    }

                    const dayName = format(currentIterDate, "EEEE");
                    const isWknd = weekendDays.includes(dayName);
                    const includeWeekends = includeWeekendsForAutoLogs ?? assignmentSettings.includeWeekendsForAutoLogs ?? false;

                    if (isWknd && !includeWeekends) {
                        totalSkipped++;
                        currentIterDate = addDays(currentIterDate, 1);
                        continue;
                    }

                    if (isLockedDay(format(currentIterDate, "yyyy-MM-dd"))) {
                        totalSkipped++;
                        currentIterDate = addDays(currentIterDate, 1);
                        continue;
                    }

                    if (blockType === "MATERIAL" || (blockType === "LABOUR" && !isPersonLabour)) {
                        const qty = block.quantity ?? null;
                        const workType = blockType === "MATERIAL" ? "Material" : "Labour";
                        await tx.execute(`
                            INSERT INTO \`daily_time_logs\` (
                                date, assignmentId, assignmentBlockId, customerId, projectId,
                                blockType, isBillable, isInternal,
                                vehicleId, operatorId, materialId, labourTypeId,
                                workType, quantity, workedHours, regularHours, overtimeHours, holidayHours,
                                isWeekend, isHoliday, autoGenerated,
                                resourceNameSnapshot, rateSnapshot, detourBlockId, labourMode,
                                remarks, createdAt, updatedAt
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, 0, 0, 0, 0, ?, 0, 1, ?, ?, ?, ?, ?, NOW(), NOW())
                        `, [
                            currentIterDate, assignment.id, block.id, assignment.customerId, assignment.projectId,
                            blockType, block.isBillable ?? 1, assignment.isInternal ?? 0,
                            blockType === "MATERIAL" ? block.materialId : null,
                            blockType === "LABOUR" ? block.labourTypeId : null,
                            workType, qty,
                            isWknd ? 1 : 0,
                            resourceNameSnapshot, rateSnapshot, block.detourBlockId ?? null, labourMode,
                            "Auto-generated backfill missing logs",
                        ]);
                    } else {
                        let workedHours;
                        if (isTimedShift) {
                            // Timed shift: duration IS the full worked hours — plannedOvertimeHours
                            // (a legacy full-day-block concept) does not apply.
                            workedHours = Number(shiftDurationHours || 0);
                        } else {
                            // Person labour ignores planned OT (kept in the block, not billed) while the labour OT switch is off.
                            const plannedOT = isPersonLabour && !labourOtEnabled ? 0 : Number(plannedOvertimeHours || 0);
                            workedHours = clampWorkedHours(fullDayLimit, plannedOT); // never more than 24h
                        }
                        let regularHours, overtimeHours, holidayHours = 0, isHolidayFlag = 0;
                        let operatorRegularHours = null, operatorOvertimeHours = null, operatorHolidayHours = null, operatorIsHolidayFlag = null;
                        const rowVehicleId = blockType === "VEHICLE" ? (block.vehicleId || null) : null;
                        const rowOperatorId = blockType === "VEHICLE" ? (block.withOperator ? (block.operatorId || null) : null) : (blockType === "OPERATOR" ? (block.operatorId || null) : null);
                        if (blockType === "VEHICLE") {
                            // VEHICLE: weekday and weekend behave identically — no overtime, just worked hours x rate
                            regularHours = workedHours;
                            overtimeHours = 0;
                            // A riding operator, however, DOES accrue real OT/holiday — store
                            // their split separately since the vehicle's own columns stay flat.
                            if (rowOperatorId) {
                                const opSplit = splitOperatorHours(workedHours, { isWeekend: isWknd, weekendTreatedAs, otLimit });
                                operatorRegularHours = opSplit.regularHours;
                                operatorOvertimeHours = opSplit.overtimeHours;
                                operatorHolidayHours = opSplit.holidayHours;
                                operatorIsHolidayFlag = opSplit.isHolidayFlag;
                            }
                        } else if (isPersonLabour) {
                            const split = splitLabourHours(workedHours, { isWeekend: isWknd, weekendTreatedAs, otLimit }, labourOtEnabled);
                            regularHours = split.regularHours;
                            overtimeHours = split.overtimeHours;
                            holidayHours = split.holidayHours;
                            isHolidayFlag = split.isHolidayFlag;
                        } else {
                            const opSplit = splitOperatorHours(workedHours, { isWeekend: isWknd, weekendTreatedAs, otLimit });
                            regularHours = opSplit.regularHours;
                            overtimeHours = opSplit.overtimeHours;
                            holidayHours = opSplit.holidayHours;
                            isHolidayFlag = opSplit.isHolidayFlag;
                        }
                        const workType = isPersonLabour ? (isTimedShift ? "Shift" : "Labour") : (isTimedShift ? "Shift" : (blockType === "OPERATOR" ? (block.workType || "Full Day") : "Full Day"));
                        const shiftStartAt = isTimedShift ? computeShiftStartAt(format(currentIterDate, "yyyy-MM-dd"), shiftStartTime) : null;

                        // Defensive backstop: skip (don't silently double-book) if this shift
                        // would collide with another block's already-existing log — see the
                        // matching comment in services/timeLogGenerator.js.
                        if (isTimedShift) {
                            const shiftEndAt = computeShiftEndAt(shiftStartAt, workedHours);
                            const conflict = await checkTimeLogShiftConflict({
                                vehicleId: rowVehicleId, operatorId: rowOperatorId,
                                labourId: isPersonLabour ? block.labourTypeId : null,
                                dateStr: format(currentIterDate, "yyyy-MM-dd"),
                                intervalStart: shiftStartAt,
                                intervalEnd: shiftEndAt,
                            });
                            if (conflict.conflict) {
                                console.warn(
                                    `[generate-missing-logs] Skipped block ${block.id} (${blockType}) for ${format(currentIterDate, "yyyy-MM-dd")}: ` +
                                    `would overlap ${conflict.resourceType} log #${conflict.conflictingLog.id}. Needs manual review.`
                                );
                                totalConflicted++;
                                currentIterDate = addDays(currentIterDate, 1);
                                continue;
                            }
                        }

                        await tx.execute(`
                            INSERT INTO \`daily_time_logs\` (
                                date, assignmentId, assignmentBlockId, customerId, projectId,
                                blockType, isBillable, isInternal,
                                vehicleId, operatorId, materialId, labourTypeId,
                                workType, quantity, workedHours, regularHours, overtimeHours, holidayHours,
                                operatorRegularHours, operatorOvertimeHours, operatorHolidayHours, operatorIsHoliday,
                                isWeekend, isHoliday, autoGenerated,
                                resourceNameSnapshot, rateSnapshot, operatorRateSnapshot, detourBlockId,
                                isTimedShift, shiftStartAt, labourMode, rentTypeSnapshot,
                                remarks, createdAt, updatedAt
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
                        `, [
                            currentIterDate, assignment.id, block.id, assignment.customerId, assignment.projectId,
                            blockType, block.isBillable ?? 1, assignment.isInternal ?? 0,
                            rowVehicleId, rowOperatorId,
                            isPersonLabour ? block.labourTypeId : null,
                            workType, isPersonLabour ? 1 : null,
                            workedHours, regularHours, overtimeHours, holidayHours,
                            operatorRegularHours, operatorOvertimeHours, operatorHolidayHours, operatorIsHolidayFlag,
                            isWknd ? 1 : 0, isHolidayFlag,
                            resourceNameSnapshot, rateSnapshot, operatorRateSnapshot, block.detourBlockId ?? null,
                            isTimedShift ? 1 : 0, shiftStartAt, labourMode, rentTypeSnapshot,
                            "Auto-generated backfill missing logs",
                        ]);
                    }

                    totalCreated++;
                    currentIterDate = addDays(currentIterDate, 1);
                }
            }
            }
        });

        if (processedCount === 0) {
            return NextResponse.json({ message: "No valid assignments with deployment blocks were found to process." }, { status: 400 });
        }

        await logActivity("ADMIN", 0, "GENERATE_MISSING_LOGS", `Missing logs generated for assignments [${ids.join(",")}]: ${totalCreated} created, ${totalSkipped} skipped, ${totalConflicted} conflicted`);
        return NextResponse.json({
            message: `Successfully generated ${totalCreated} missing logs across ${processedCount} assignments (Skipped ${totalSkipped} existing or excluded logs).`
                + (totalConflicted ? ` ${totalConflicted} skipped due to a shift-time conflict — needs manual review.` : ""),
            createdCount: totalCreated,
            skippedCount: totalSkipped,
            conflictedCount: totalConflicted
        }, { status: 200 });

    } catch (error) {
        console.error("Error generating missing logs:", error);
        return NextResponse.json({ message: "Internal server error" }, { status: 500 });
    }
}
