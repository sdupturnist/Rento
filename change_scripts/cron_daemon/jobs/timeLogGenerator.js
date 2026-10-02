const { db, withTransaction } = require("../db");
const { ensureDailyTimeLogColumns } = require("../columns");

function toLocalDateStr(date) {
    const d = new Date(date);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const SHIFT_TIME_PATTERN = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

// Mirrors src/app/lib/shift-utils.js's computeShiftStartAt/computeShiftEndAt — duplicated here
// (rather than imported) because RENT_CRON is a standalone CommonJS daemon that can't resolve
// the Next.js app's "@/" ESM modules.
function computeShiftStartAt(dateStr, shiftStartTime) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const match = SHIFT_TIME_PATTERN.exec(String(shiftStartTime || "").trim());
    if (!match) throw new Error(`Invalid shift time string: ${shiftStartTime}`);
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    const seconds = match[3] !== undefined ? Number(match[3]) : 0;
    return new Date(y, m - 1, d, hours, minutes, seconds, 0);
}

function computeShiftEndAt(shiftStartAt, durationHours) {
    const startAt = shiftStartAt instanceof Date ? shiftStartAt : new Date(shiftStartAt);
    return new Date(startAt.getTime() + Number(durationHours) * 60 * 60 * 1000);
}

function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
    return aStart < bEnd && bStart < aEnd;
}

// Mirrors src/app/lib/hour-split.js's splitOperatorHours() — duplicated here for the same
// reason as computeShiftStartAt above. A vehicle's own rent is always flat (no overtime);
// this only ever applies to an OPERATOR's hours, whether riding a VEHICLE block, staffing a
// standalone OPERATOR block, or covering a DETOUR service block. Keep the two in sync.
function splitOperatorHours(workedHours, { isWeekend, weekendTreatedAs, otLimit }) {
    const worked = Number(workedHours || 0);
    if (isWeekend && weekendTreatedAs === "HOLIDAY") {
        return { regularHours: 0, overtimeHours: 0, holidayHours: worked, isHolidayFlag: 1 };
    }
    if (isWeekend && weekendTreatedAs === "OVERTIME") {
        return { regularHours: 0, overtimeHours: worked, holidayHours: 0, isHolidayFlag: 0 };
    }
    return {
        regularHours: Math.min(worked, otLimit),
        overtimeHours: Math.max(0, worked - otLimit),
        holidayHours: 0,
        isHolidayFlag: 0,
    };
}

// Mirrors src/app/lib/hour-split.js's splitLabourHours(): person-mode labour uses the
// operator split; with OT disabled every overtime hour is billed as a regular hour (holiday
// hours keep their premium). Keep in sync.
function splitLabourHours(workedHours, opts, otEnabled = true) {
    const split = splitOperatorHours(workedHours, opts);
    if (otEnabled === false || otEnabled === 0) {
        return { ...split, regularHours: split.regularHours + split.overtimeHours, overtimeHours: 0 };
    }
    return split;
}

// Mirrors availability.js's logInterval(): the real [start, end) instant a persisted
// daily_time_logs row occupies — a timed shift's concrete interval, or a legacy full-day
// row's [local midnight, next local midnight).
function logInterval(row) {
    if (row.isTimedShift && row.shiftStartAt) {
        const start = new Date(row.shiftStartAt);
        return { start, end: computeShiftEndAt(start, row.workedHours) };
    }
    const start = new Date(row.date);
    const localMidnight = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    return { start: localMidnight, end: new Date(localMidnight.getTime() + 24 * 60 * 60 * 1000) };
}

// Mirrors availability.js's checkTimeLogShiftConflict(): before creating a timed-shift log,
// make sure it doesn't overlap another already-persisted log for the same vehicle/operator.
async function checkTimeLogShiftConflict({ vehicleId, operatorId, labourId, dateStr, intervalStart, intervalEnd }) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const prevDateStr = toLocalDateStr(new Date(y, m - 1, d - 1));
    const nextDateStr = toLocalDateStr(new Date(y, m - 1, d + 1));

    const findConflict = async (column, resourceId) => {
        if (!resourceId) return null;
        const [rows] = await db(`
            SELECT id, date, isTimedShift, shiftStartAt, workedHours, resourceNameSnapshot
            FROM \`daily_time_logs\`
            WHERE \`${column}\` = ? AND date IN (?, ?, ?)
        `, [resourceId, prevDateStr, dateStr, nextDateStr]);
        for (const row of rows || []) {
            const { start, end } = logInterval(row);
            if (intervalsOverlap(intervalStart, intervalEnd, start, end)) return row;
        }
        return null;
    };

    const vehicleConflict = await findConflict("vehicleId", vehicleId);
    if (vehicleConflict) return { conflict: true, resourceType: "vehicle", conflictingLog: vehicleConflict };
    const operatorConflict = await findConflict("operatorId", operatorId);
    if (operatorConflict) return { conflict: true, resourceType: "operator", conflictingLog: operatorConflict };
    // labourId is only passed for PERSON-mode labour.
    const labourConflict = await findConflict("labourTypeId", labourId);
    if (labourConflict) return { conflict: true, resourceType: "labourer", conflictingLog: labourConflict };
    return { conflict: false };
}

async function generateDailyTimeLogs(params = new Date()) {
    // Idempotent, INFORMATION_SCHEMA-guarded — this daemon has no other migration hook, and an
    // unmigrated tenant DB would otherwise throw "Unknown column" on the INSERT below and
    // silently drop that day's generated logs for the whole tenant with nobody watching.
    await ensureDailyTimeLogColumns();

    const isManualTrigger = typeof params === "object" && "assignmentId" in params;
    const targetDate = isManualTrigger ? new Date() : params;
    const specificAssignmentId = isManualTrigger ? params.assignmentId : undefined;

    const y = targetDate.getFullYear();
    const m = targetDate.getMonth() + 1;
    const d = targetDate.getDate();
    const targetDateStr = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

    const [companyRows] = await db("SELECT * FROM `company_settings` LIMIT 1");
    const companySettings = companyRows?.[0] || {};
    const [assignSettingsRows] = await db("SELECT * FROM `assignment_settings` LIMIT 1");
    const assignmentSettings = assignSettingsRows?.[0] || {};

    // Live OT flag for person-mode labour (the timesheet re-derives from its own snapshot).
    let labourOtEnabled = false; // no settings row yet => OT off (matches getLabourSettingsStrict)
    try {
        const [lsRows] = await db("SELECT labourOtEnabled FROM `entity_code_settings` WHERE entityType = 'LABOUR' LIMIT 1");
        if (lsRows?.[0]) labourOtEnabled = Number(lsRows[0].labourOtEnabled ?? 1) !== 0;
    } catch (e) {
        // Only an unmigrated column is a definitive answer (no person labour yet => OT off). Any other
        // DB error must fail this run so a hiccup never silently changes how labour hours are split.
        if (e?.code === "ER_BAD_FIELD_ERROR" || e?.errno === 1054) labourOtEnabled = false;
        else throw e;
    }

    const globalFullDayHours = Number(companySettings.fullDayHours || 8);
    const overtimeStartsAfter = Number(companySettings.overtimeStartsAfter ?? globalFullDayHours);
    const weekendTreatedAs = companySettings.weekendTreatedAs || "OVERTIME";

    // Parse weekend days or default
    let weekendDays = [];
    try {
        weekendDays = typeof companySettings.weekendDays === "string"
            ? JSON.parse(companySettings.weekendDays)
            : (Array.isArray(companySettings.weekendDays) ? companySettings.weekendDays : []);
    } catch (e) {
        weekendDays = [];
    }

    const dayName = targetDate.toLocaleDateString("en-US", { weekday: "long" });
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

    const [activeAssignments] = await db(query, qParams);

    let createdCount = 0;
    let skippedCount = 0;
    let conflictedCount = 0;
    let failedCount = 0;

    for (const assignment of (activeAssignments || [])) {
        // One bad assignment (bad data, FK/constraint error) must not abort the rest of the
        // batch: its own transaction rolls back, it is counted + logged, and we move on.
        const before = { createdCount, skippedCount, conflictedCount };
        try {
        await withTransaction(async (tx) => {
            let fullDayLimit = globalFullDayHours;
            let otLimit = overtimeStartsAfter;

            if (assignment.projectId) {
                const [projRows] = await tx.execute(
                    "SELECT fullDayHours, overtimeStartsAfter FROM `projects` WHERE id = ? LIMIT 1",
                    [assignment.projectId]
                );
                const proj = projRows?.[0];
                if (proj) {
                    if (proj.fullDayHours !== null) fullDayLimit = Number(proj.fullDayHours);
                    if (proj.overtimeStartsAfter !== null) otLimit = Number(proj.overtimeStartsAfter);
                    else if (proj.fullDayHours !== null) otLimit = Number(proj.fullDayHours);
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

                // Child blocks of a DETOUR parent inherit scheduling settings from the parent
                let enableAutoTimeLogs = block.enableAutoTimeLogs;
                let includeWeekendsForAutoLogs = block.includeWeekendsForAutoLogs;
                let plannedOvertimeHours = block.plannedOvertimeHours;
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
                    `SELECT id FROM \`daily_time_logs\` WHERE assignmentBlockId = ? AND date = ? LIMIT 1`,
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
                        const plannedOT = Number(plannedOvertimeHours || 0);
                        workedHours = fullDayLimit + plannedOT;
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
                        const plannedOT = Number(plannedOvertimeHours || 0);
                        workedHours = fullDayLimit + plannedOT;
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
                        quantity = 1;
                        if (isTimedShift) {
                            workType = "Shift";
                            workedHours = Number(shiftDurationHours || 0);
                        } else {
                            workedHours = fullDayLimit + (labourOtEnabled ? Number(plannedOvertimeHours || 0) : 0); // planned OT ignored while labour OT is off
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

                // Defensive backstop: a timed shift generated for this block/date could collide
                // with another block's already-persisted log for the same vehicle/operator.
                // Skip and flag for review rather than silently double-booking.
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

module.exports = {
    generateDailyTimeLogs,
};
