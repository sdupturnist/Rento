import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { format } from "date-fns";
import { toLocalDateStr } from "@/app/lib/date-utils";
import { ensureDailyTimeLogColumns } from "@/app/lib/daily-time-log-columns";
import { computeShiftStartAt, computeShiftEndAt } from "@/app/lib/shift-utils";
import { checkTimeLogShiftConflict } from "@/app/lib/availability";
import { splitOperatorHours, splitLabourHours, resolveDayHourLimits, clampWorkedHours } from "@/app/lib/hour-split";
import { getLabourSettingsStrict } from "@/app/lib/labour-mode";

export async function generateDailyTimeLogs(params = new Date()) {
    await ensureDailyTimeLogColumns();

    const isManualTrigger = typeof params === "object" && "assignmentId" in params;
    const targetDate = isManualTrigger ? new Date() : params;
    const specificAssignmentId = isManualTrigger ? params.assignmentId : undefined;

    const y = targetDate.getFullYear();
    const m = targetDate.getMonth() + 1;
    const d = targetDate.getDate();
    const targetDateStr = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

    const [companyRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
    const companySettings = companyRows?.[0] || {};
    const [assignSettingsRows] = await dbTenant("SELECT * FROM `assignment_settings` LIMIT 1");
    const assignmentSettings = assignSettingsRows?.[0] || {};

    const { labourOtEnabled } = await getLabourSettingsStrict();

    const globalFullDayHours = Number(companySettings.fullDayHours || 8);
    const overtimeStartsAfter = Number(companySettings.overtimeStartsAfter ?? globalFullDayHours);
    const weekendTreatedAs = companySettings.weekendTreatedAs || "OVERTIME";
    const weekendDays = companySettings.weekendDays || [];
    const dayName = format(targetDate, "EEEE");
    const isWknd = weekendDays.includes(dayName);

    let query = `
        SELECT a.*
        FROM \`assignments\` a
        WHERE a.status = 'ACTIVE'
          AND DATE(a.startDate) <= ?
          AND DATE(a.endDate) >= ?
    `;
    const qParams = [targetDateStr, targetDateStr];
    if (specificAssignmentId) {
        query += " AND a.id = ?";
        qParams.push(specificAssignmentId);
    }

    const [activeAssignments] = await dbTenant(query, qParams);

    let createdCount = 0;
    let skippedCount = 0;
    let conflictedCount = 0;
    let failedCount = 0;

    for (const assignment of (activeAssignments || [])) {
        // One bad assignment (bad data, FK/constraint error) must not abort the rest of the
        // batch: its own transaction rolls back, it is counted + logged, and we move on.
        const before = { createdCount, skippedCount, conflictedCount };
        try {
        await withTenantTransaction(async (tx) => {
            let fullDayLimit = globalFullDayHours;
            let otLimit = overtimeStartsAfter;

            if (assignment.projectId) {
                const [projRows] = await tx.execute(
                    "SELECT fullDayHours, overtimeStartsAfter FROM `projects` WHERE id = ? LIMIT 1",
                    [assignment.projectId]
                );
                const proj = projRows?.[0];
                if (proj) {
                    // A project value <= 0 means "not set" (resolveDayHourLimits), never 0 hours.
                    ({ fullDayLimit, otLimit } = resolveDayHourLimits({
                        projectFullDayHours: proj.fullDayHours,
                        projectOvertimeStartsAfter: proj.overtimeStartsAfter,
                        globalFullDayHours,
                        globalOvertimeStartsAfter: overtimeStartsAfter,
                    }));
                }
            }

            const [blocks] = await tx.execute(`
                SELECT b.* FROM \`assignment_blocks\` b
                WHERE b.assignmentId = ?
            `, [assignment.id]);

            for (const block of (blocks || [])) {
                const blockType = block.blockType || "VEHICLE";

                // DETOUR parent blocks generate no DTL — children handle their own
                if (blockType === "DETOUR") continue;

                const blockStartStr = toLocalDateStr(block.startDate);
                const blockEndStr = toLocalDateStr(block.endDate);

                if (targetDateStr < blockStartStr || targetDateStr > blockEndStr) continue;

                let enableAutoTimeLogs = block.enableAutoTimeLogs;
                let includeWeekendsForAutoLogs = block.includeWeekendsForAutoLogs;
                let plannedOvertimeHours = block.plannedOvertimeHours;
                // Detour child blocks don't carry their own shift pattern — they share the
                // parent detour block's, same as the other auto-time-log settings above.
                let isTimedShift = block.isTimedShift;
                let shiftStartTime = block.shiftStartTime;
                let shiftDurationHours = block.shiftDurationHours;

                if (block.detourBlockId) {
                    const [parentRows] = await tx.execute(
                        `SELECT enableAutoTimeLogs, includeWeekendsForAutoLogs, plannedOvertimeHours,
                                isTimedShift, shiftStartTime, shiftDurationHours
                         FROM \`assignment_blocks\` WHERE id = ? LIMIT 1`,
                        [block.detourBlockId]
                    );
                    if (parentRows && parentRows.length > 0) {
                        const parentBlock = parentRows[0];
                        enableAutoTimeLogs = parentBlock.enableAutoTimeLogs;
                        includeWeekendsForAutoLogs = parentBlock.includeWeekendsForAutoLogs;
                        plannedOvertimeHours = parentBlock.plannedOvertimeHours;
                        isTimedShift = parentBlock.isTimedShift;
                        shiftStartTime = parentBlock.shiftStartTime;
                        shiftDurationHours = parentBlock.shiftDurationHours;
                    }
                }

                const shiftStartAt = isTimedShift ? computeShiftStartAt(targetDateStr, shiftStartTime) : null;

                if (!enableAutoTimeLogs) continue;
                if (block.status === "STOPPED") continue;

                const includeWeekends = includeWeekendsForAutoLogs ?? assignmentSettings.includeWeekendsForAutoLogs ?? false;
                if (isWknd && !includeWeekends) continue;

                const [existing] = await tx.execute(
                    `SELECT id FROM \`daily_time_logs\` WHERE assignmentBlockId = ? AND DATE(date) = ? LIMIT 1`,
                    [block.id, targetDateStr]
                );
                if (existing?.length > 0) { skippedCount++; continue; }

                let vehicleId = null, operatorId = null, materialId = null, labourTypeId = null;
                let workType = null, quantity = null;
                let workedHours = 0, regularHours = 0, overtimeHours = 0, holidayHours = 0, isHolidayFlag = 0;
                let operatorRegularHours = null, operatorOvertimeHours = null, operatorHolidayHours = null, operatorIsHolidayFlag = null;
                let resourceNameSnapshot = null, rateSnapshot = null, operatorRateSnapshot = null;
                let labourMode = null;
                let rentTypeSnapshot = null; // unit (HOURLY/DAILY/MONTHLY) that rateSnapshot is expressed in (VEHICLE rows only)

                if (blockType === "VEHICLE") {
                    vehicleId = block.vehicleId || null;
                    operatorId = block.withOperator ? (block.operatorId || null) : null;
                    if (isTimedShift) {
                        // Timed shift: duration IS the full worked hours — plannedOvertimeHours
                        // (a legacy full-day-block concept) does not apply.
                        workType = "Shift";
                        workedHours = Number(shiftDurationHours || 0);
                    } else {
                        workType = "Full Day";
                        workedHours = clampWorkedHours(fullDayLimit, plannedOvertimeHours); // never more than 24h
                    }
                    // VEHICLE: weekday and weekend behave identically — no overtime, just worked hours x rate
                    regularHours = workedHours;
                    // A riding operator, however, DOES accrue real OT/holiday — store their
                    // split separately since the vehicle's own columns above stay flat.
                    if (operatorId) {
                        const opSplit = splitOperatorHours(workedHours, { isWeekend: isWknd, weekendTreatedAs, otLimit });
                        operatorRegularHours = opSplit.regularHours;
                        operatorOvertimeHours = opSplit.overtimeHours;
                        operatorHolidayHours = opSplit.holidayHours;
                        operatorIsHolidayFlag = opSplit.isHolidayFlag;
                    }
                    if (block.vehicleId) {
                        const [vRows] = await tx.execute(
                            `SELECT regNo, baseRentAmount, baseRentType FROM \`vehicles\` WHERE id = ? LIMIT 1`,
                            [block.vehicleId]
                        );
                        resourceNameSnapshot = vRows?.[0]?.regNo ?? null;
                        rateSnapshot = vRows?.[0]?.baseRentAmount ?? null;
                        rentTypeSnapshot = rateSnapshot != null ? (vRows?.[0]?.baseRentType ?? null) : null;
                    }
                    if (operatorId) {
                        const [oRows] = await tx.execute(
                            `SELECT hourlyRate FROM \`operators\` WHERE id = ? LIMIT 1`,
                            [operatorId]
                        );
                        operatorRateSnapshot = oRows?.[0]?.hourlyRate ?? null;
                    }
                } else if (blockType === "OPERATOR") {
                    operatorId = block.operatorId || null;
                    if (isTimedShift) {
                        workType = "Shift";
                        workedHours = Number(shiftDurationHours || 0);
                    } else {
                        workType = block.workType || "Full Day";
                        workedHours = clampWorkedHours(fullDayLimit, plannedOvertimeHours); // never more than 24h
                    }
                    const opSplit = splitOperatorHours(workedHours, { isWeekend: isWknd, weekendTreatedAs, otLimit });
                    regularHours = opSplit.regularHours;
                    overtimeHours = opSplit.overtimeHours;
                    holidayHours = opSplit.holidayHours;
                    isHolidayFlag = opSplit.isHolidayFlag;
                    if (block.operatorId) {
                        const [oRows] = await tx.execute(
                            `SELECT name, hourlyRate FROM \`operators\` WHERE id = ? LIMIT 1`,
                            [block.operatorId]
                        );
                        resourceNameSnapshot = oRows?.[0]?.name ?? null;
                        rateSnapshot = oRows?.[0]?.hourlyRate ?? null;
                    }
                } else if (blockType === "MATERIAL") {
                    materialId = block.materialId || null;
                    quantity = block.quantity ?? null;
                    workType = "Material";
                    if (block.materialId) {
                        const [mRows] = await tx.execute(
                            `SELECT name, costPerDay FROM \`materials\` WHERE id = ? LIMIT 1`,
                            [block.materialId]
                        );
                        resourceNameSnapshot = mRows?.[0]?.name ?? null;
                        rateSnapshot = mRows?.[0]?.costPerDay ?? null;
                    }
                } else if (blockType === "LABOUR") {
                    labourTypeId = block.labourTypeId || null;
                    workType = "Labour";
                    let lRow = null;
                    if (block.labourTypeId) {
                        const [lRows] = await tx.execute(
                            `SELECT labourType, costPerDay, hourlyRate, labourMode FROM \`labours\` WHERE id = ? LIMIT 1`,
                            [block.labourTypeId]
                        );
                        lRow = lRows?.[0] ?? null;
                    }
                    labourMode = lRow?.labourMode === "PERSON" ? "PERSON" : "QUANTITY";
                    resourceNameSnapshot = lRow?.labourType ?? null;
                    if (labourMode === "PERSON") {
                        // Person labour behaves like an operator: one named person, hours, optional OT.
                        quantity = 1;
                        if (isTimedShift) {
                            workType = "Shift";
                            workedHours = Number(shiftDurationHours || 0);
                        } else {
                            // Planned OT is ignored (not cleared) while the labour OT switch is off.
                            workedHours = clampWorkedHours(fullDayLimit, labourOtEnabled ? plannedOvertimeHours : 0);
                        }
                        const split = splitLabourHours(workedHours, { isWeekend: isWknd, weekendTreatedAs, otLimit }, labourOtEnabled);
                        regularHours = split.regularHours;
                        overtimeHours = split.overtimeHours;
                        holidayHours = split.holidayHours;
                        isHolidayFlag = split.isHolidayFlag;
                        rateSnapshot = lRow?.hourlyRate ?? null;
                    } else {
                        quantity = block.quantity ?? null;
                        rateSnapshot = lRow?.costPerDay ?? null;
                    }
                }

                // Defensive backstop: a timed shift generated for this block/date could
                // collide with another block's log that already exists for the same
                // vehicle/operator (e.g. someone hand-edited a nearby day's shift into an
                // overlap after this block's pattern was set up). Rather than silently
                // creating a double-booked row, skip it and flag it for review — the
                // conflict-check on create/edit is the primary defense; this only catches
                // whatever slips past it.
                if (isTimedShift && (blockType === "VEHICLE" || blockType === "OPERATOR" || (blockType === "LABOUR" && labourMode === "PERSON"))) {
                    const shiftEndAt = computeShiftEndAt(shiftStartAt, workedHours);
                    const conflict = await checkTimeLogShiftConflict({
                        vehicleId, operatorId,
                        labourId: labourMode === "PERSON" ? labourTypeId : null,
                        dateStr: targetDateStr,
                        intervalStart: shiftStartAt,
                        intervalEnd: shiftEndAt,
                    });
                    if (conflict.conflict) {
                        console.warn(
                            `[timeLogGenerator] Skipped block ${block.id} (${blockType}) for ${targetDateStr}: ` +
                            `would overlap ${conflict.resourceType} log #${conflict.conflictingLog.id}. Needs manual review.`
                        );
                        conflictedCount++;
                        continue;
                    }
                }

                await tx.execute(`
                    INSERT INTO \`daily_time_logs\` (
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
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
                `, [
                    targetDateStr, assignment.id, block.id,
                    assignment.customerId || null, assignment.projectId || null,
                    blockType, block.isBillable ?? 1, assignment.isInternal ?? 0,
                    vehicleId, operatorId, materialId, labourTypeId,
                    workType, quantity,
                    workedHours, regularHours, overtimeHours, holidayHours,
                    operatorRegularHours, operatorOvertimeHours, operatorHolidayHours, operatorIsHolidayFlag,
                    isWknd ? 1 : 0, isHolidayFlag,
                    resourceNameSnapshot, rateSnapshot, operatorRateSnapshot, block.detourBlockId ?? null,
                    isTimedShift ? 1 : 0, shiftStartAt, labourMode, rentTypeSnapshot,
                    "Auto-generated based on assignment plan",
                ]);

                createdCount++;
            }
        });
        } catch (err) {
            // Roll the counters back with the transaction so they reflect only committed rows.
            ({ createdCount, skippedCount, conflictedCount } = before);
            failedCount++;
            console.error(`[timeLogGenerator] Assignment ${assignment.id} failed for ${targetDateStr}: ${err?.message || err}`);
        }
    }

    return { created: createdCount, skipped: skippedCount, conflicted: conflictedCount, failed: failedCount };
}
