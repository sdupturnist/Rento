import { dbTenant } from "@/app/lib/db";
import { format } from "date-fns";
import { formatShiftLabel } from "@/app/lib/shift-utils";
import { splitOperatorHours, splitLabourHours, positiveFullDayHours } from "@/app/lib/hour-split";
import { effectiveRentType, toHourlyRate, normalizeMonthlyRateBasis } from "@/app/lib/rent-type-snapshot";
import { getStoredHourBuckets } from "@/app/lib/report-snapshots";

/**
 * Appended to a grouping key for a timed-shift DTL row so two different
 * shift blocks for the same resource on the same date produce separate
 * timesheet lines (per-shift billing), instead of collapsing into one row
 * the way two overlapping legacy day-blocks for the same resource never
 * could in the first place (availability checks already prevent that).
 * Legacy (non-timed) rows are completely unaffected — this is always "".
 */
function shiftKeySuffix(log) {
    return log.isTimedShift ? `-b${log.assignmentBlockId}` : "";
}

/**
 * Human-readable shift time range to append to a timesheet line's resource
 * label (e.g. "Operator X [06:00–14:00]"), so a customer/report reading two
 * same-day, same-resource lines can tell them apart. workedHours is used as
 * the duration since that's the log's actual (possibly manually-corrected)
 * hours — matches what was really billed better than the block's originally
 * planned duration would.
 */
function shiftLabelSuffix(log) {
    if (!log.isTimedShift || !log.shiftStartAt) return "";
    return ` [${formatShiftLabel(log.shiftStartAt, log.workedHours)}]`;
}

/**
 * Safely appends the shift label suffix to a (possibly null) base name —
 * avoids `null + string` silently producing the literal text "null [...]".
 */
function appendShiftLabel(baseName, log) {
    const suffix = shiftLabelSuffix(log);
    if (!suffix) return baseName ?? null;
    return baseName ? `${baseName}${suffix}` : suffix.trim();
}

/**
 * Bundle Package ("detour") pricing frozen onto a timesheet line at generation: whether the
 * parent block bills as one bundle and the per-day package price (block price, else template
 * default). Invoices read these, never the live block/template. NULL for non-bundle logs.
 */
function bundleSnapshot(log) {
    if (!log.detourBlockId) return { bundleBillingSnapshot: null, bundlePriceSnapshot: null };
    const price = log.detour_bundlePrice != null ? Number(log.detour_bundlePrice)
        : (log.detour_bundleCostPerDay != null ? Number(log.detour_bundleCostPerDay) : null);
    return { bundleBillingSnapshot: log.detour_bundleBilling ? 1 : 0, bundlePriceSnapshot: price };
}

/**
 * Hour buckets to BILL for an operator-style log (riding operator, standalone OPERATOR block,
 * person labour): the buckets stored on the DTL when it was written, so a later change of the
 * company's OT / weekend settings never re-prices an existing log. Only a legacy row without
 * stored buckets falls back to re-splitting the worked hours with `resplit()`.
 *
 * Same rule the operator / labour-person reports use (getStoredHourBuckets), so billing and
 * reports agree. Riding operator: operatorRegularHours/OvertimeHours/HolidayHours (NULL on legacy
 * rows). Otherwise regularHours/overtimeHours/holidayHours - NOT NULL columns defaulting to 0, so
 * an all-zero set on a log with worked hours can only be a legacy row and also falls back.
 */
function storedOperatorBuckets(log, riding, resplit) {
    return getStoredHourBuckets({ ...log, workedHours: Number(log.workedHours || 0) }, { ridingOperator: riding }) || resplit();
}

/**
 * Fetch timesheet_lines with all resource JOINs for a given timesheet ID.
 * Used by: [id]/route.js (GET), [id]/send/route.js, generate/route.js (notification)
 */
export async function fetchTimesheetLines(timesheetId) {
    const [lines] = await dbTenant(`
        SELECT l.*, v.vehicleCode, m.name as modelName, o.name as operatorName,
               mat.name as materialName, lab.labourType as labourTypeName,
               dst.name as detourTemplateName
        FROM \`timesheet_lines\` l
        LEFT JOIN \`vehicles\` v ON v.id = l.vehicleId
        LEFT JOIN \`vehicle_models\` m ON m.id = v.modelId
        LEFT JOIN \`operators\` o ON o.id = l.operatorId
        LEFT JOIN \`materials\` mat ON mat.id = l.materialId
        LEFT JOIN \`labours\` lab ON lab.id = l.labourTypeId
        LEFT JOIN \`assignment_blocks\` ab ON ab.id = l.detourBlockId
        LEFT JOIN \`detour_service_templates\` dst ON dst.id = ab.detourTemplateId
        WHERE l.timesheetId = ?
        ORDER BY l.date ASC
    `, [timesheetId]);
    return lines || [];
}

/**
 * Build the daily_time_logs SELECT query with all resource JOINs.
 * Returns { sql, params } ready for dbTenant(sql, params).
 * Used by: generate/route.js, regenerate/route.js
 */
export function buildDTLQuery({ isInternal, customerId, projectId, periodStart, periodEnd, assignmentIds }) {
    let sql = `
        SELECT l.*,
            v.baseRentAmount, v.baseRentType, v.defaultRentCycle, v.regNo as vehicle_regNo, v.ownership as vehicle_ownership,
            o.hourlyRate, o.name as operator_name,
            mat.costPerDay as material_costPerDay, mat.name as material_name,
            lab.costPerDay as labour_costPerDay, lab.hourlyRate as labour_hourlyRate, lab.labourType as labour_type_name,
            ab.billingCycle as block_billingCycle, a.billingCycle as assignment_billingCycle,
            pb.bundleBilling as detour_bundleBilling, pb.bundlePrice as detour_bundlePrice, pdst.bundleCostPerDay as detour_bundleCostPerDay
        FROM \`daily_time_logs\` l
        JOIN \`assignments\` a ON a.id = l.assignmentId
        LEFT JOIN \`vehicles\` v ON v.id = l.vehicleId
        LEFT JOIN \`operators\` o ON o.id = l.operatorId
        LEFT JOIN \`materials\` mat ON mat.id = l.materialId
        LEFT JOIN \`labours\` lab ON lab.id = l.labourTypeId
        LEFT JOIN \`assignment_blocks\` ab ON ab.id = l.assignmentBlockId
        LEFT JOIN \`assignment_blocks\` pb ON pb.id = l.detourBlockId
        LEFT JOIN \`detour_service_templates\` pdst ON pdst.id = pb.detourTemplateId
        WHERE l.date >= ? AND l.date <= ?
          AND l.isBillable = 1
          AND a.status IN ('ACTIVE', 'COMPLETED')
    `;
    const params = [periodStart, periodEnd];

    if (isInternal) {
        sql += " AND l.isInternal = 1";
    } else {
        sql += " AND l.customerId = ?";
        params.push(customerId);
        if (projectId) {
            sql += " AND l.projectId = ?";
            params.push(projectId);
        }
    }

    if (assignmentIds && assignmentIds.length > 0) {
        const placeholders = assignmentIds.map(() => "?").join(",");
        sql += ` AND l.assignmentId IN (${placeholders})`;
        params.push(...assignmentIds);
    }

    return { sql, params };
}

/**
 * Aggregate daily_time_log rows into grouped timesheet line entries (one per resource per day).
 * Used by: generate/route.js, regenerate/route.js
 */
/**
 * `labourOtEnabled` only affects PERSON-mode labour logs (decided per log by its own
 * `labourMode` snapshot, never a live setting). When false their would-be overtime hours are
 * billed as regular hours; holiday hours keep the holiday multiplier.
 */
export function aggregateLogsIntoLines(logs, { fullDayHours, overtimeStartsAfter, overtimeMultiplier, holidayMultiplier, weekendTreatedAs = "OVERTIME", labourOtEnabled = true, monthlyRateBasis = "FIXED_30" }) {
    const groupedLines = new Map();
    fullDayHours = positiveFullDayHours(fullDayHours); // stored 0/NaN would turn rates into Infinity/NaN
    const otStarts = overtimeStartsAfter ?? fullDayHours;
    monthlyRateBasis = normalizeMonthlyRateBasis(monthlyRateBasis);

    for (const log of logs) {
        const blockType = log.blockType || "VEHICLE";
        const d = new Date(log.date);
        const dateStr = !isNaN(d.getTime())
            ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
            : "";

        if (blockType === "VEHICLE" && log.operatorId) {
            // 1. Process Vehicle Part (Dry Rent)
            const vehicleKey = `V-${dateStr}-${log.vehicleId}-0${shiftKeySuffix(log)}`;
            if (!groupedLines.has(vehicleKey)) {
                groupedLines.set(vehicleKey, {
                    blockType: "VEHICLE",
                    isBillable: log.isBillable ?? 1,
                    date: log.date,
                    vehicleId: log.vehicleId || null,
                    operatorId: null,
                    materialId: null,
                    labourTypeId: null,
                    regularHours: 0, overtimeHours: 0, holidayHours: 0, billedHours: 0,
                    quantity: 0, calculatedAmount: 0,
                    detourBlockId: log.detourBlockId ?? null,
                    ...bundleSnapshot(log),
                    assignmentBlockId: log.assignmentBlockId ?? null,
                    resourceNameSnapshot: appendShiftLabel(log.vehicle_regNo ?? log.resourceNameSnapshot ?? null, log),
                    rateSnapshot: log.rateSnapshot ?? log.baseRentAmount ?? null,
                    // Unit rateSnapshot is in: the log's own snapshot, else the vehicle's current type.
                    rentTypeSnapshot: effectiveRentType({ rateSnapshot: log.rateSnapshot, rentTypeSnapshot: log.rentTypeSnapshot, currentRentType: log.baseRentType }) ?? null,
                });
            }

            const vehicleEntry = groupedLines.get(vehicleKey);
            const worked = Number(log.workedHours || 0);

            // VEHICLE: weekday and weekend behave identically — no overtime, just worked hours x rate
            let logRegular = 0, logOvertime = 0, logHoliday = 0;
            if (log.isHoliday) logHoliday = worked;
            else logRegular = worked;
            vehicleEntry.regularHours += logRegular;
            vehicleEntry.overtimeHours += logOvertime;
            vehicleEntry.holidayHours += logHoliday;

            // Prefer the rate captured on the DTL row at log-creation time (rateSnapshot) so a
            // later rate change doesn't retroactively alter historical billing. Falls back to the
            // live-joined rate only for DTL rows created before rateSnapshot/operatorRateSnapshot
            // existed on this row.
            const rawRate = Number(log.rateSnapshot ?? log.baseRentAmount ?? 0);
            const vHourlyRate = toHourlyRate(rawRate, effectiveRentType({ rateSnapshot: log.rateSnapshot, rentTypeSnapshot: log.rentTypeSnapshot, currentRentType: log.baseRentType }), fullDayHours, { monthlyRateBasis, date: log.date });
            const totalHrs = logRegular + logOvertime + logHoliday;
            // Block override wins if set; otherwise the assignment's own billingCycle is the
            // real default (what the "Default (DAILY)" placeholder on the block's override
            // field promises) — only fall back to the vehicle's own master-record default if
            // even the assignment never had a cycle set.
            const effectiveCycle = log.block_billingCycle || log.assignment_billingCycle || log.defaultRentCycle;
            let vehicleCost = 0;
            let billedHrs = 0;
            if (totalHrs === 0) {
                vehicleCost = 0;
                billedHrs = 0;
            } else if (effectiveCycle === "DAILY") {
                const dailyRate = vHourlyRate * fullDayHours;
                if (totalHrs <= fullDayHours) {
                    vehicleCost = dailyRate;
                    // A short day under Daily billing still bills a full day's rent — surface
                    // that as a distinct "billed hours" figure alongside the real worked hours
                    // (regularHours/overtimeHours/holidayHours/totalHours), which stay untouched.
                    billedHrs = fullDayHours;
                } else {
                    vehicleCost = dailyRate + (totalHrs - fullDayHours) * vHourlyRate;
                    billedHrs = totalHrs;
                }
            } else {
                vehicleCost = totalHrs * vHourlyRate;
                billedHrs = totalHrs;
            }
            vehicleEntry.calculatedAmount += vehicleCost;
            vehicleEntry.billedHours += billedHrs;

            // 2. Process Operator Part
            const operatorKey = `O-${dateStr}-${log.operatorId}${shiftKeySuffix(log)}`;
            if (!groupedLines.has(operatorKey)) {
                const operatorName = log.operator_name || "Operator";
                const vehicleReg = log.vehicle_regNo ? ` (on ${log.vehicle_regNo})` : "";
                groupedLines.set(operatorKey, {
                    blockType: "OPERATOR",
                    isBillable: log.isBillable ?? 1,
                    date: log.date,
                    vehicleId: log.vehicleId || null,
                    operatorId: log.operatorId || null,
                    materialId: null,
                    labourTypeId: null,
                    regularHours: 0, overtimeHours: 0, holidayHours: 0,
                    quantity: 0, calculatedAmount: 0,
                    detourBlockId: log.detourBlockId ?? null,
                    ...bundleSnapshot(log),
                    assignmentBlockId: log.assignmentBlockId ?? null,
                    resourceNameSnapshot: appendShiftLabel(`${operatorName}${vehicleReg}`, log),
                    // operatorRateSnapshot is captured for VEHICLE+operator blocks; falls back to
                    // the live rate for DTL rows created before that column existed.
                    rateSnapshot: log.operatorRateSnapshot ?? log.hourlyRate ?? null,
                });
            }

            const operatorEntry = groupedLines.get(operatorKey);
            const { regularHours: opRegular, overtimeHours: opOvertime, holidayHours: opHoliday } = storedOperatorBuckets(log, true, () => splitOperatorHours(worked, {
                isWeekend: !!(log.isHoliday || log.isWeekend),
                weekendTreatedAs: log.isHoliday ? "HOLIDAY" : weekendTreatedAs,
                otLimit: otStarts,
            }));
            operatorEntry.regularHours += opRegular;
            operatorEntry.overtimeHours += opOvertime;
            operatorEntry.holidayHours += opHoliday;

            const opRate = Number(log.operatorRateSnapshot ?? log.hourlyRate ?? 0);
            operatorEntry.calculatedAmount += opRegular * opRate
                + opOvertime * opRate * overtimeMultiplier
                + opHoliday * opRate * holidayMultiplier;

        } else {
            // Process normally (VEHICLE without operator, OPERATOR, MATERIAL, LABOUR)
            const isPersonLabour = blockType === "LABOUR" && log.labourMode === "PERSON";
            let key;
            if (blockType === "VEHICLE") key = `V-${dateStr}-${log.vehicleId}-0${shiftKeySuffix(log)}`;
            else if (blockType === "OPERATOR") key = `O-${dateStr}-${log.operatorId}${shiftKeySuffix(log)}`;
            else if (blockType === "MATERIAL") key = `M-${dateStr}-${log.materialId}`;
            else if (isPersonLabour) key = `LP-${dateStr}-${log.labourTypeId}${shiftKeySuffix(log)}`;
            else key = `L-${dateStr}-${log.labourTypeId}`;

            if (!groupedLines.has(key)) {
                let resourceNameSnapshot = null, rateSnapshot = null, rentTypeSnapshot = null;
                if (blockType === "VEHICLE") {
                    resourceNameSnapshot = log.vehicle_regNo; rateSnapshot = log.rateSnapshot ?? log.baseRentAmount;
                    rentTypeSnapshot = effectiveRentType({ rateSnapshot: log.rateSnapshot, rentTypeSnapshot: log.rentTypeSnapshot, currentRentType: log.baseRentType }) ?? null;
                }
                else if (blockType === "OPERATOR") { resourceNameSnapshot = log.operator_name; rateSnapshot = log.rateSnapshot ?? log.hourlyRate; }
                else if (blockType === "MATERIAL") { resourceNameSnapshot = log.material_name; rateSnapshot = log.rateSnapshot ?? log.material_costPerDay; }
                else if (isPersonLabour) { resourceNameSnapshot = log.labour_type_name; rateSnapshot = log.rateSnapshot ?? log.labour_hourlyRate; }
                else { resourceNameSnapshot = log.labour_type_name; rateSnapshot = log.rateSnapshot ?? log.labour_costPerDay; }

                // MATERIAL/LABOUR blocks are never timed shifts (quantity-based, not
                // hours-based) — appendShiftLabel is a no-op for them either way.
                resourceNameSnapshot = appendShiftLabel(resourceNameSnapshot ?? log.resourceNameSnapshot ?? null, log);

                groupedLines.set(key, {
                    blockType,
                    isBillable: log.isBillable ?? 1,
                    date: log.date,
                    vehicleId: blockType === "VEHICLE" ? (log.vehicleId || null) : null,
                    operatorId: (blockType === "VEHICLE" || blockType === "OPERATOR") ? (log.operatorId || null) : null,
                    materialId: blockType === "MATERIAL" ? (log.materialId || null) : null,
                    labourTypeId: blockType === "LABOUR" ? (log.labourTypeId || null) : null,
                    regularHours: 0, overtimeHours: 0, holidayHours: 0, billedHours: null,
                    quantity: isPersonLabour ? 1 : 0, calculatedAmount: 0,
                    labourMode: blockType === "LABOUR" ? (isPersonLabour ? "PERSON" : "QUANTITY") : null,
                    detourBlockId: log.detourBlockId ?? null,
                    ...bundleSnapshot(log),
                    assignmentBlockId: log.assignmentBlockId ?? null,
                    resourceNameSnapshot,
                    rateSnapshot: rateSnapshot ?? null,
                    rentTypeSnapshot,
                });
            }

            const entry = groupedLines.get(key);
            const worked = Number(log.workedHours || 0);

            if (isPersonLabour) {
                // Person labour: hours-based exactly like an operator, with the OT switch.
                // Stored buckets win; the timesheet's labour OT switch still folds OT into regular.
                const stored = storedOperatorBuckets(log, false, () => null);
                const { regularHours: pReg, overtimeHours: pOt, holidayHours: pHol } = stored
                    ? (labourOtEnabled === false || labourOtEnabled === 0
                        ? { ...stored, regularHours: stored.regularHours + stored.overtimeHours, overtimeHours: 0 }
                        : stored)
                    : splitLabourHours(worked, {
                        isWeekend: !!(log.isHoliday || log.isWeekend),
                        weekendTreatedAs: log.isHoliday ? "HOLIDAY" : weekendTreatedAs,
                        otLimit: otStarts,
                    }, labourOtEnabled);
                entry.regularHours += pReg;
                entry.overtimeHours += pOt;
                entry.holidayHours += pHol;
                const pRate = Number(log.rateSnapshot ?? log.labour_hourlyRate ?? 0);
                entry.calculatedAmount += pReg * pRate + pOt * pRate * overtimeMultiplier + pHol * pRate * holidayMultiplier;
            } else if (blockType === "MATERIAL" || blockType === "LABOUR") {
                const qty = Number(log.quantity || 0);
                const liveRate = blockType === "MATERIAL" ? log.material_costPerDay : log.labour_costPerDay;
                const rate = Number(log.rateSnapshot ?? liveRate ?? 0);
                entry.quantity += qty;
                entry.calculatedAmount += rate * qty;
            } else {
                let logRegular = 0, logOvertime = 0, logHoliday = 0;
                if (blockType === "OPERATOR") {
                    ({ regularHours: logRegular, overtimeHours: logOvertime, holidayHours: logHoliday } = storedOperatorBuckets(log, false, () => splitOperatorHours(worked, {
                        isWeekend: !!(log.isHoliday || log.isWeekend),
                        weekendTreatedAs: log.isHoliday ? "HOLIDAY" : weekendTreatedAs,
                        otLimit: otStarts,
                    })));
                } else if (log.vehicle_ownership === "THIRD_PARTY") {
                    // Third-party vehicle with no operator in the system: it comes with the
                    // owner's own driver, so its hours are split like an operator's
                    // (normal up to the OT limit, the rest overtime; weekend/holiday per settings).
                    // Display split only: the vehicle amount below is still worked hours x rate.
                    ({ regularHours: logRegular, overtimeHours: logOvertime, holidayHours: logHoliday } = splitOperatorHours(worked, {
                        isWeekend: !!(log.isHoliday || log.isWeekend),
                        weekendTreatedAs: log.isHoliday ? "HOLIDAY" : weekendTreatedAs,
                        otLimit: otStarts,
                    }));
                } else {
                    // VEHICLE: weekday and weekend behave identically — no overtime, just worked hours x rate
                    if (log.isHoliday) logHoliday = worked;
                    else logRegular = worked;
                }
                entry.regularHours += logRegular;
                entry.overtimeHours += logOvertime;
                entry.holidayHours += logHoliday;

                if (blockType === "VEHICLE") {
                    const rawRate = Number(log.rateSnapshot ?? log.baseRentAmount ?? 0);
                    const vHourlyRate = toHourlyRate(rawRate, effectiveRentType({ rateSnapshot: log.rateSnapshot, rentTypeSnapshot: log.rentTypeSnapshot, currentRentType: log.baseRentType }), fullDayHours, { monthlyRateBasis, date: log.date });
                    const totalHrs = logRegular + logOvertime + logHoliday;
                    // Block override wins if set; otherwise the assignment's own billingCycle is
                    // the real default (what the "Default (DAILY)" placeholder on the block's
                    // override field promises) — only fall back to the vehicle's own
                    // master-record default if even the assignment never had a cycle set.
                    const effectiveCycle = log.block_billingCycle || log.assignment_billingCycle || log.defaultRentCycle;
                    let vehicleCost = 0;
                    let billedHrs = 0;
                    if (totalHrs === 0) {
                        vehicleCost = 0;
                        billedHrs = 0;
                    } else if (effectiveCycle === "DAILY") {
                        const dailyRate = vHourlyRate * fullDayHours;
                        if (totalHrs <= fullDayHours) {
                            vehicleCost = dailyRate;
                            // A short day under Daily billing still bills a full day's rent —
                            // surface that as a distinct "billed hours" figure alongside the
                            // real worked hours, which stay untouched.
                            billedHrs = fullDayHours;
                        } else {
                            vehicleCost = dailyRate + (totalHrs - fullDayHours) * vHourlyRate;
                            billedHrs = totalHrs;
                        }
                    } else {
                        vehicleCost = totalHrs * vHourlyRate;
                        billedHrs = totalHrs;
                    }
                    entry.calculatedAmount += vehicleCost;
                    entry.billedHours = (entry.billedHours ?? 0) + billedHrs;
                } else if (blockType === "OPERATOR") {
                    const opRate = Number(log.rateSnapshot ?? log.hourlyRate ?? 0);
                    entry.calculatedAmount += logRegular * opRate
                        + logOvertime * opRate * overtimeMultiplier
                        + logHoliday * opRate * holidayMultiplier;
                }
            }
        }
    }

    return Array.from(groupedLines.values());
}

/**
 * A DTL has no direct FK to timesheet_lines/timesheets — it's matched into a
 * timesheet by customer/project/isInternal scope + falling within that
 * timesheet's period range, the same scoping generate/route.js uses when
 * originally pulling DTLs in. Once that timesheet is approved (or invoiced),
 * its DTLs must be locked — editing/deleting them afterward would silently
 * desync the already-approved/billed totals from the source data.
 * `anyStatus: true` also matches DRAFT timesheets (used for deletes: a log that has been pulled
 * into any timesheet can't be deleted until that timesheet is deleted first).
 * Used by: api/time-logs/route.js (bulk DELETE), api/time-logs/[id]/route.js (PUT, DELETE)
 */
export async function findBlockingTimesheet(dtl, { anyStatus = false } = {}) {
    const [rows] = await dbTenant(`
        SELECT t.id, t.timesheetCode, t.status, t.approvedAt
        FROM \`timesheets\` t
        WHERE t.isInternal = ?
          AND t.customerId <=> ?
          AND t.projectId <=> ?
          AND t.periodStart <= ? AND t.periodEnd >= ?
          AND ${timesheetCoversAssignmentSql("t", "?")}
          ${anyStatus ? "" : "AND (t.approvedAt IS NOT NULL OR t.status = 'INVOICED')"}
        LIMIT 1
    `, [dtl.isInternal ? 1 : 0, dtl.customerId, dtl.projectId, dtl.date, dtl.date, dtl.assignmentId ?? null]);
    return rows?.[0] || null;
}

/**
 * Several timesheets may share one customer + project + period (one per assignment, or any split
 * of the assignments), so "scope + date" alone no longer says which timesheet a log belongs to.
 * A timesheet covers an assignment when it is linked to it in `timesheet_assignments`; an older
 * timesheet with NO links at all keeps the legacy scope-only meaning (it covers everything in its
 * scope and period). `tsAlias` is the timesheets alias, `assignmentExpr` an SQL expression (column
 * such as "l.assignmentId", or "?") for the log's assignment.
 */
export function timesheetCoversAssignmentSql(tsAlias, assignmentExpr) {
    return `(
        NOT EXISTS (SELECT 1 FROM \`timesheet_assignments\` cov0 WHERE cov0.timesheetId = ${tsAlias}.id)
        OR EXISTS (SELECT 1 FROM \`timesheet_assignments\` cov1 WHERE cov1.timesheetId = ${tsAlias}.id AND cov1.assignmentId = ${assignmentExpr})
    )`;
}

/**
 * Insert timesheet_lines rows for a given timesheetId within an existing transaction.
 * Used by: generate/route.js, regenerate/route.js
 */
export async function insertTimesheetLines(tx, timesheetId, lines) {
    for (const line of lines) {
        const totalHours = line.regularHours + line.overtimeHours + line.holidayHours;
        await tx.execute(`
            INSERT INTO \`timesheet_lines\` (
                timesheetId, date,
                blockType, isBillable,
                vehicleId, operatorId, materialId, labourTypeId,
                regularHours, overtimeHours, holidayHours, totalHours, billedHours,
                quantity, calculatedAmount,
                detourBlockId, assignmentBlockId, resourceNameSnapshot, rateSnapshot, labourMode, rentTypeSnapshot,
                bundleBillingSnapshot, bundlePriceSnapshot,
                createdAt, updatedAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
        `, [
            timesheetId, line.date,
            line.blockType, line.isBillable,
            line.vehicleId, line.operatorId, line.materialId, line.labourTypeId,
            line.regularHours, line.overtimeHours, line.holidayHours, totalHours, line.billedHours ?? null,
            line.quantity || null, line.calculatedAmount,
            line.detourBlockId, line.assignmentBlockId ?? null, line.resourceNameSnapshot, line.rateSnapshot,
            line.labourMode ?? null, line.rentTypeSnapshot ?? null,
            line.bundleBillingSnapshot ?? null, line.bundlePriceSnapshot ?? null,
        ]);
    }
}

/**
 * Total hours of a set of timesheet lines WITHOUT double counting a riding operator: a VEHICLE
 * line and its paired OPERATOR line (same timesheet, date, vehicle and assignment block) are the
 * same physical hours, so only the OPERATOR line counts. This is the rule the timesheet PDF and
 * e-mail already use; the Timesheet report used to add both. Lines must carry timesheetId (when
 * several timesheets are mixed), date, blockType, vehicleId, assignmentBlockId and totalHours.
 */
export function sumUnpairedLineHours(lines) {
    const key = (l) => `${l.timesheetId ?? ""}-${new Date(l.date).getTime()}-${l.vehicleId}-${l.assignmentBlockId ?? ""}`;
    const paired = new Set(
        (lines || []).filter((l) => l.blockType === "OPERATOR" && l.vehicleId).map(key)
    );
    return (lines || []).reduce((sum, l) => {
        if (l.blockType === "VEHICLE" && paired.has(key(l))) return sum;
        return sum + (Number(l.totalHours) || 0);
    }, 0);
}

/**
 * Non-blocking warnings for resources that would bill nothing on a timesheet: a billable,
 * non-detour resource with worked hours / quantity whose total amount is 0 (a zero or missing
 * rate is snapshotted onto the logs and otherwise stays invisible until the invoice).
 * Returns de-duplicated human-readable strings.
 */
export function findZeroBilledResources(lines) {
    const totals = new Map();
    for (const l of lines || []) {
        if (l.detourBlockId) continue; // bundled detour days are priced on the invoice
        if (l.isBillable === 0 || l.isBillable === false) continue;
        const worked = Number(l.regularHours || 0) + Number(l.overtimeHours || 0) + Number(l.holidayHours || 0) + Number(l.quantity || 0);
        if (!(worked > 0)) continue;
        const name = String(l.resourceNameSnapshot || l.blockType || "Resource").replace(/\s*\[.*?\]\s*$/, "");
        const key = `${l.blockType || "VEHICLE"}|${name}`;
        const entry = totals.get(key) || { name, blockType: l.blockType || "VEHICLE", amount: 0 };
        entry.amount += Number(l.calculatedAmount || 0);
        totals.set(key, entry);
    }
    return [...totals.values()]
        .filter((e) => Math.round(e.amount * 100) === 0)
        .map((e) => `${e.name} (${e.blockType.toLowerCase()}) bills 0 on this timesheet - its rate is 0 or missing.`);
}

/** Wording for the "log is in a timesheet" refusal. */
export function describeBlockingTimesheet(ts) {
    const kind = ts.status === "INVOICED" ? "an invoiced" : ts.approvedAt ? "an approved" : "a";
    return `${kind} timesheet (${ts.timesheetCode})`;
}
