import { AsyncLocalStorage } from "node:async_hooks";
import { dbTenant } from "@/app/lib/db";
import { AppError } from "@/app/lib/errors";
import { toLocalDateStr, toLocalMidnight } from "@/app/lib/date-utils";
import { shiftInterval, intervalsOverlap, computeShiftEndAt } from "@/app/lib/shift-utils";

// Availability reads normally go through the shared pool. A caller that already holds a
// transaction connection (assignment create/update/reactivate, which take the resource row
// locks first) runs its checks via `withAvailabilityExecutor(tx, fn)` so the reads reuse THAT
// connection instead of grabbing a second pooled one — otherwise N concurrent saves each
// holding a connection while waiting for another can exhaust the 15-connection pool.
const executorStore = new AsyncLocalStorage();
function dbq(sql, params = []) {
    const tx = executorStore.getStore();
    return tx ? tx.execute(sql, params) : dbTenant(sql, params);
}
export function withAvailabilityExecutor(tx, fn) {
    return tx ? executorStore.run(tx, fn) : fn();
}

const DAY_NAME_TO_NUM = {
    Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6,
};

/**
 * A VEHICLE block's operatorId only represents a live commitment when withOperator=1 —
 * unchecking "With Operator" can leave a stale operatorId behind (see v2.7.4). Standalone
 * OPERATOR blocks always have withOperator=0 (the flag doesn't apply to that type), so
 * operatorId alone is authoritative there. Single source of truth for this gate, reused
 * across every SQL query and JS read site that checks whether a block's operator is live.
 */
export function operatorLiveSql(alias = "b") {
    const p = alias ? `${alias}.` : "";
    return `(${p}blockType != 'VEHICLE' OR ${p}withOperator = 1)`;
}

export function isOperatorLive(block) {
    return !!block?.operatorId && (block.blockType !== "VEHICLE" || !!block.withOperator);
}

/**
 * Write-side counterpart to isOperatorLive/operatorLiveSql: normalizes a VEHICLE block's
 * operatorId to null whenever withOperator is false, so a stale id can never be persisted
 * in the first place regardless of what the client sent. OPERATOR blocks pass through
 * untouched — withOperator doesn't gate them.
 */
export function normalizeOperatorId(block) {
    if ((block.blockType ?? "VEHICLE") === "VEHICLE" && !block.withOperator) return null;
    return block.operatorId ?? null;
}

async function getWeekendNumbers() {
    const [rows] = await dbq("SELECT weekendDays FROM `company_settings` LIMIT 1");
    const days = rows?.[0]?.weekendDays ?? [];
    return days.map(d => DAY_NAME_TO_NUM[d] ?? -1).filter(n => n >= 0);
}

function generateDateSet(startDate, endDate, includeWeekends, weekendNumbers) {
    const set = new Set();
    
    // Parse start date safely to local midnight
    let cur;
    if (startDate instanceof Date) {
        cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate(), 0, 0, 0, 0);
    } else {
        const [y, m, d] = String(startDate).split('T')[0].split('-').map(Number);
        cur = new Date(y, m - 1, d, 0, 0, 0, 0);
    }

    // Parse end date safely to local midnight
    let end;
    if (endDate instanceof Date) {
        end = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(), 0, 0, 0, 0);
    } else {
        const [y, m, d] = String(endDate).split('T')[0].split('-').map(Number);
        end = new Date(y, m - 1, d, 0, 0, 0, 0);
    }

    while (cur <= end) {
        const isWeekend = weekendNumbers.includes(cur.getDay());
        if (includeWeekends || !isWeekend) {
            const yyyy = cur.getFullYear();
            const mm = String(cur.getMonth() + 1).padStart(2, '0');
            const dd = String(cur.getDate()).padStart(2, '0');
            set.add(`${yyyy}-${mm}-${dd}`);
        }
        cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
    }
    return set;
}

/**
 * Like generateDateSet, but for a timed-shift block: includes every calendar
 * day its recurring shift pattern touches, INCLUDING the day after an
 * overnight shift's spillover. Used as the conservative fallback when
 * checking a timed shift against a legacy (non-timed) block/day-range, and
 * as the day-level pre-filter before precise interval checks between two
 * timed shifts.
 */
function generateShiftTouchedDateSet(startDate, endDate, shiftStartTime, shiftDurationHours, includeWeekends, weekendNumbers) {
    const set = new Set();

    let cur;
    if (startDate instanceof Date) {
        cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate(), 0, 0, 0, 0);
    } else {
        const [y, m, d] = String(startDate).split('T')[0].split('-').map(Number);
        cur = new Date(y, m - 1, d, 0, 0, 0, 0);
    }

    let end;
    if (endDate instanceof Date) {
        end = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(), 0, 0, 0, 0);
    } else {
        const [y, m, d] = String(endDate).split('T')[0].split('-').map(Number);
        end = new Date(y, m - 1, d, 0, 0, 0, 0);
    }

    while (cur <= end) {
        const isWeekend = weekendNumbers.includes(cur.getDay());
        if (includeWeekends || !isWeekend) {
            const dateStr = toLocalDateStr(cur);
            set.add(dateStr);
            const { isOvernight } = shiftInterval(dateStr, shiftStartTime, shiftDurationHours);
            if (isOvernight) {
                const next = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
                set.add(toLocalDateStr(next));
            }
        }
        cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
    }
    return set;
}

/**
 * Precise overlap check between two recurring timed-shift ranges: for every
 * day the proposed range's shift occurs, compares its real [start, end)
 * interval against the existing range's occurrences on the same day and
 * adjacent days (an occurrence can only ever touch its own start day and,
 * if overnight, the following day — so adjacent-day comparison is
 * sufficient and avoids an O(daysA * daysB) scan). Strict, end-exclusive:
 * back-to-back shifts (one ending exactly when the other starts) don't
 * conflict.
 */
function timedShiftRangesOverlap(
    aStartDate, aEndDate, aShiftStartTime, aShiftDurationHours, aIncludeWeekends,
    bStartDate, bEndDate, bShiftStartTime, bShiftDurationHours, bIncludeWeekends,
    weekendNumbers
) {
    // Cheap pre-filter: if no calendar day is touched by both ranges (accounting for
    // overnight spillover), there is no way any occurrence can overlap — skip the
    // precise per-day scan entirely.
    const aTouchedDates = generateShiftTouchedDateSet(aStartDate, aEndDate, aShiftStartTime, aShiftDurationHours, aIncludeWeekends, weekendNumbers);
    const bTouchedDates = generateShiftTouchedDateSet(bStartDate, bEndDate, bShiftStartTime, bShiftDurationHours, bIncludeWeekends, weekendNumbers);
    if (![...aTouchedDates].some(d => bTouchedDates.has(d))) return false;

    // Precise check: for every day A's shift actually starts on, compare its real
    // interval against B's occurrences starting the same day or an adjacent day (an
    // occurrence can only ever touch its own start day and, if overnight, the
    // following one — so adjacent-day comparison is sufficient and avoids an
    // O(daysA * daysB) scan).
    const aStartDays = generateDateSet(aStartDate, aEndDate, aIncludeWeekends, weekendNumbers);
    const bStartDays = generateDateSet(bStartDate, bEndDate, bIncludeWeekends, weekendNumbers);

    for (const aDay of aStartDays) {
        const aOcc = shiftInterval(aDay, aShiftStartTime, aShiftDurationHours);
        const aDayDate = new Date(aOcc.startAt.getFullYear(), aOcc.startAt.getMonth(), aOcc.startAt.getDate());
        for (const offset of [-1, 0, 1]) {
            const candidate = new Date(aDayDate);
            candidate.setDate(candidate.getDate() + offset);
            const candidateStr = toLocalDateStr(candidate);
            if (!bStartDays.has(candidateStr)) continue;
            const bOcc = shiftInterval(candidateStr, bShiftStartTime, bShiftDurationHours);
            if (intervalsOverlap(aOcc.startAt, aOcc.endAt, bOcc.startAt, bOcc.endAt)) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Symmetric overlap primitive between two "allocation"-shaped ranges
 * ({ startDate, endDate, includeWeekends, shiftOptions }), where
 * shiftOptions is null for a legacy date-only allocation or
 * { shiftStartTime, shiftDurationHours } for a timed shift. Dispatches to
 * the precise timed-vs-timed interval check when both sides carry a shift
 * pattern, or the conservative day-touched-set check (identical to the
 * pre-shift-support behaviour) whenever either side is legacy/date-only.
 */
export function allocationsOverlap(a, b, weekendNumbers) {
    const aTimed = !!a.shiftOptions;
    const bTimed = !!b.shiftOptions;

    if (aTimed && bTimed) {
        return timedShiftRangesOverlap(
            a.startDate, a.endDate, a.shiftOptions.shiftStartTime, a.shiftOptions.shiftDurationHours, a.includeWeekends,
            b.startDate, b.endDate, b.shiftOptions.shiftStartTime, b.shiftOptions.shiftDurationHours, b.includeWeekends,
            weekendNumbers
        );
    }

    const aDates = aTimed
        ? generateShiftTouchedDateSet(a.startDate, a.endDate, a.shiftOptions.shiftStartTime, a.shiftOptions.shiftDurationHours, a.includeWeekends, weekendNumbers)
        : generateDateSet(a.startDate, a.endDate, a.includeWeekends, weekendNumbers);
    const bDates = bTimed
        ? generateShiftTouchedDateSet(b.startDate, b.endDate, b.shiftOptions.shiftStartTime, b.shiftOptions.shiftDurationHours, b.includeWeekends, weekendNumbers)
        : generateDateSet(b.startDate, b.endDate, b.includeWeekends, weekendNumbers);
    return [...aDates].some(d => bDates.has(d));
}

/**
 * Decides whether a proposed allocation conflicts with one existing
 * `assignment_blocks` row. Thin adapter over allocationsOverlap().
 */
function blockConflictsWithProposed(
    startDate, endDate, includeWeekends, shiftOptions,
    block, weekendNumbers
) {
    return allocationsOverlap(
        { startDate, endDate, includeWeekends, shiftOptions },
        {
            startDate: new Date(block.startDate),
            endDate: new Date(block.endDate),
            includeWeekends: !!block.includeWeekendsForAutoLogs,
            shiftOptions: block.isTimedShift
                ? { shiftStartTime: block.shiftStartTime, shiftDurationHours: block.shiftDurationHours }
                : null,
        },
        weekendNumbers
    );
}

/**
 * `available:false` with NO conflicts means the resource itself is not bookable (missing or its
 * status is not ACTIVE) - there is no other booking to name. Build a clear 409 that names it
 * instead of letting callers dereference conflicts[0] (TypeError -> HTTP 500).
 */
export async function inactiveResourceError(type, id, source) {
    const table = type === "VEHICLE" ? "vehicles" : type === "OPERATOR" ? "operators" : "labours";
    const label = type === "VEHICLE" ? "Vehicle" : type === "OPERATOR" ? "Operator" : "Labourer";
    const nameCol = type === "VEHICLE" ? "vehicleCode, regNo" : type === "OPERATOR" ? "operatorCode, name" : "labourCode, labourType";
    let name = `#${id}`;
    let status = null;
    try {
        const [rows] = await dbq(`SELECT status, ${nameCol} FROM \`${table}\` WHERE id = ? LIMIT 1`, [id]);
        const r = rows?.[0];
        if (!r) return new AppError(`${label} is not available: ${source} references a ${label.toLowerCase()} (#${id}) that no longer exists.`, 409);
        status = r.status;
        name = type === "VEHICLE" ? `${r.vehicleCode}${r.regNo ? ` (${r.regNo})` : ""}`
            : type === "OPERATOR" ? `${r.operatorCode ? `${r.operatorCode} ` : ""}${r.name || ""}`.trim()
            : `${r.labourCode ? `${r.labourCode} ` : ""}${r.labourType || ""}`.trim();
    } catch {
        // fall through with the id-only description
    }
    return new AppError(`${label} is not available: ${name} cannot be booked because its status is ${status || "unknown"} (only ACTIVE ${label.toLowerCase()}s can be booked). Source: ${source}.`, 409);
}

// Detour children inherit the PARENT detour block's weekend/shift pattern when the time-log
// generator runs (timeLogGenerator.js), so the conflict queries must read the effective values,
// not the child row's own (children never persist isTimedShift/shift fields). Weekends use
// child OR parent - the same rule the payload validation applies - so that part can only tighten.
const EFFECTIVE_BLOCK_COLS = `
               IF(pb.id IS NULL, b.includeWeekendsForAutoLogs, IF(b.includeWeekendsForAutoLogs = 1 OR pb.includeWeekendsForAutoLogs = 1, 1, 0)) AS includeWeekendsForAutoLogs,
               IF(pb.id IS NULL, b.isTimedShift, pb.isTimedShift) AS isTimedShift,
               IF(pb.id IS NULL, b.shiftStartTime, pb.shiftStartTime) AS shiftStartTime,
               IF(pb.id IS NULL, b.shiftDurationHours, pb.shiftDurationHours) AS shiftDurationHours`;
const PARENT_BLOCK_JOIN = "LEFT JOIN `assignment_blocks` pb ON pb.id = b.detourBlockId";

export async function checkVehicleAvailability(vehicleId, startDate, endDate, includeWeekends = true, excludeAssignmentId = null, shiftOptions = null) {
    const [vRows] = await dbq("SELECT status FROM `vehicles` WHERE id = ? LIMIT 1", [vehicleId]);
    if (!vRows?.[0] || vRows[0].status !== "ACTIVE") {
        return { available: false, conflicts: [] };
    }

    const weekendNumbers = await getWeekendNumbers();
    const proposedDates = generateDateSet(startDate, endDate, includeWeekends, weekendNumbers);
    if (proposedDates.size === 0) return { available: true, conflicts: [] };

    const params = [vehicleId];
    if (excludeAssignmentId) params.push(excludeAssignmentId);

    const [blocks] = await dbq(`
        SELECT b.id AS blockId, b.startDate, b.endDate,${EFFECTIVE_BLOCK_COLS},
               a.id AS assignmentId, a.assignmentCode, c.companyName, p.name AS projectName,
               (SELECT COUNT(*) FROM \`assignment_blocks\` b2 WHERE b2.assignmentId = b.assignmentId
                 AND (b2.startDate < b.startDate OR (b2.startDate = b.startDate AND b2.id <= b.id))) AS blockPosition
        FROM \`assignment_blocks\` b
        JOIN \`assignments\` a ON a.id = b.assignmentId
        ${PARENT_BLOCK_JOIN}
        LEFT JOIN \`customers\` c ON c.id = a.customerId
        LEFT JOIN \`projects\` p ON p.id = a.projectId
        WHERE b.vehicleId = ?
          AND b.status != 'STOPPED'
          AND a.status IN ('ACTIVE', 'DRAFT')
          ${excludeAssignmentId ? "AND a.id != ?" : ""}
    `, params);

    const conflicts = [];
    for (const block of blocks || []) {
        if (blockConflictsWithProposed(startDate, endDate, includeWeekends, shiftOptions, block, weekendNumbers)) {
            conflicts.push({
                assignmentId: block.assignmentId,
                assignmentBlockId: block.blockId,
                blockPosition: block.blockPosition,
                assignmentCode: block.assignmentCode,
                customer: block.companyName || "Internal",
                project: block.projectName || "N/A",
                startDate: block.startDate,
                endDate: block.endDate,
            });
        }
    }

    return { available: conflicts.length === 0, conflicts };
}

export async function checkOperatorAvailability(operatorId, startDate, endDate, includeWeekends = true, excludeAssignmentId = null, shiftOptions = null) {
    const [oRows] = await dbq("SELECT status FROM `operators` WHERE id = ? LIMIT 1", [operatorId]);
    if (!oRows?.[0] || oRows[0].status !== "ACTIVE") {
        return { available: false, conflicts: [] };
    }

    const weekendNumbers = await getWeekendNumbers();
    const proposedDates = generateDateSet(startDate, endDate, includeWeekends, weekendNumbers);
    if (proposedDates.size === 0) return { available: true, conflicts: [] };

    const params = [operatorId];
    if (excludeAssignmentId) params.push(excludeAssignmentId);

    const [blocks] = await dbq(`
        SELECT b.id AS blockId, b.startDate, b.endDate,${EFFECTIVE_BLOCK_COLS},
               a.id AS assignmentId, a.assignmentCode, c.companyName, p.name AS projectName,
               (SELECT COUNT(*) FROM \`assignment_blocks\` b2 WHERE b2.assignmentId = b.assignmentId
                 AND (b2.startDate < b.startDate OR (b2.startDate = b.startDate AND b2.id <= b.id))) AS blockPosition
        FROM \`assignment_blocks\` b
        JOIN \`assignments\` a ON a.id = b.assignmentId
        ${PARENT_BLOCK_JOIN}
        LEFT JOIN \`customers\` c ON c.id = a.customerId
        LEFT JOIN \`projects\` p ON p.id = a.projectId
        WHERE b.operatorId = ?
          AND ${operatorLiveSql()}
          AND b.status != 'STOPPED'
          AND a.status IN ('ACTIVE', 'DRAFT')
          ${excludeAssignmentId ? "AND a.id != ?" : ""}
    `, params);

    const conflicts = [];
    for (const block of blocks || []) {
        if (blockConflictsWithProposed(startDate, endDate, includeWeekends, shiftOptions, block, weekendNumbers)) {
            conflicts.push({
                assignmentId: block.assignmentId,
                assignmentBlockId: block.blockId,
                blockPosition: block.blockPosition,
                assignmentCode: block.assignmentCode,
                customer: block.companyName || "Internal",
                project: block.projectName || "N/A",
                startDate: block.startDate,
                endDate: block.endDate,
            });
        }
    }

    return { available: conflicts.length === 0, conflicts };
}

/**
 * Per-person availability for PERSON-mode labour. Same semantics as
 * checkOperatorAvailability (one named person, date/shift overlap), but keyed on
 * assignment_blocks.labourTypeId for blockType='LABOUR' blocks.
 */
export async function checkLabourPersonAvailability(labourId, startDate, endDate, includeWeekends = true, excludeAssignmentId = null, shiftOptions = null) {
    const [lRows] = await dbq("SELECT status, labourMode FROM `labours` WHERE id = ? LIMIT 1", [labourId]);
    if (!lRows?.[0] || lRows[0].status !== "ACTIVE") {
        return { available: false, conflicts: [] };
    }

    const weekendNumbers = await getWeekendNumbers();
    const proposedDates = generateDateSet(startDate, endDate, includeWeekends, weekendNumbers);
    if (proposedDates.size === 0) return { available: true, conflicts: [] };

    const params = [labourId];
    if (excludeAssignmentId) params.push(excludeAssignmentId);

    const [blocks] = await dbq(`
        SELECT b.id AS blockId, b.startDate, b.endDate,${EFFECTIVE_BLOCK_COLS},
               a.id AS assignmentId, a.assignmentCode, c.companyName, p.name AS projectName,
               (SELECT COUNT(*) FROM \`assignment_blocks\` b2 WHERE b2.assignmentId = b.assignmentId
                 AND (b2.startDate < b.startDate OR (b2.startDate = b.startDate AND b2.id <= b.id))) AS blockPosition
        FROM \`assignment_blocks\` b
        JOIN \`assignments\` a ON a.id = b.assignmentId
        ${PARENT_BLOCK_JOIN}
        LEFT JOIN \`customers\` c ON c.id = a.customerId
        LEFT JOIN \`projects\` p ON p.id = a.projectId
        WHERE b.labourTypeId = ?
          AND b.blockType = 'LABOUR'
          AND b.status != 'STOPPED'
          AND a.status IN ('ACTIVE', 'DRAFT')
          ${excludeAssignmentId ? "AND a.id != ?" : ""}
    `, params);

    const conflicts = [];
    for (const block of blocks || []) {
        if (blockConflictsWithProposed(startDate, endDate, includeWeekends, shiftOptions, block, weekendNumbers)) {
            conflicts.push({
                assignmentId: block.assignmentId,
                assignmentBlockId: block.blockId,
                blockPosition: block.blockPosition,
                assignmentCode: block.assignmentCode,
                customer: block.companyName || "Internal",
                project: block.projectName || "N/A",
                startDate: block.startDate,
                endDate: block.endDate,
            });
        }
    }

    return { available: conflicts.length === 0, conflicts };
}

/**
 * Real interval a persisted daily_time_logs row actually occupies: a timed
 * shift's concrete [shiftStartAt, shiftStartAt + workedHours) instant range,
 * or — for a legacy (non-timed) row — the full calendar day it claims
 * [local midnight, next local midnight). Unifying both as an interval lets
 * a single intervalsOverlap() comparison handle every combination.
 */
function logInterval(row) {
    if (row.isTimedShift && row.shiftStartAt) {
        const start = new Date(row.shiftStartAt);
        return { start, end: computeShiftEndAt(start, row.workedHours) };
    }
    const start = toLocalMidnight(row.date);
    return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

/**
 * Checks a proposed daily_time_logs interval against every OTHER log for the
 * same vehicle/operator that could possibly touch it (its own day plus the
 * immediately adjacent days, to catch overnight spillover in either
 * direction). Unlike assignment_blocks-level availability (which only knows
 * a block's *planned* recurring shift pattern), this compares what's
 * actually persisted per log — necessary because a manual entry can now
 * override a block's shift time for a single day, so two logs from
 * different blocks (or a block's default vs. a hand-corrected log) can only
 * be caught by comparing stored data, not the block config.
 */
export async function checkTimeLogShiftConflict({ excludeLogId = -1, vehicleId, operatorId, labourId, dateStr, intervalStart, intervalEnd }) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const prevDateStr = toLocalDateStr(new Date(y, m - 1, d - 1));
    const nextDateStr = toLocalDateStr(new Date(y, m - 1, d + 1));

    const findConflict = async (column, resourceId) => {
        if (!resourceId) return null;
        const [rows] = await dbq(`
            SELECT dtl.id, dtl.date, dtl.isTimedShift, dtl.shiftStartAt, dtl.workedHours, dtl.resourceNameSnapshot,
                   dtl.assignmentId, dtl.assignmentBlockId, a.assignmentCode, c.companyName, p.name AS projectName,
                   (SELECT COUNT(*) FROM \`assignment_blocks\` b2 WHERE b2.assignmentId = dtl.assignmentId
                     AND (b2.startDate < eb.startDate OR (b2.startDate = eb.startDate AND b2.id <= eb.id))) AS blockPosition
            FROM \`daily_time_logs\` dtl
            JOIN \`assignments\` a ON a.id = dtl.assignmentId
            LEFT JOIN \`customers\` c ON c.id = a.customerId
            LEFT JOIN \`projects\` p ON p.id = a.projectId
            LEFT JOIN \`assignment_blocks\` eb ON eb.id = dtl.assignmentBlockId
            WHERE dtl.\`${column}\` = ? AND dtl.id != ? AND DATE(dtl.date) IN (?, ?, ?)
        `, [resourceId, excludeLogId, prevDateStr, dateStr, nextDateStr]);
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
    // labourId is only ever passed for PERSON-mode labour (a named individual); quantity pools never overlap-check.
    const labourConflict = await findConflict("labourTypeId", labourId);
    if (labourConflict) return { conflict: true, resourceType: "labourer", conflictingLog: labourConflict };
    return { conflict: false };
}

/**
 * Checks a proposed single-day interval against OTHER assignment_blocks whose planned
 * shift/day would eventually generate a conflicting daily_time_logs row for the same
 * vehicle/operator — but haven't yet, because auto-generation hasn't run for that date, or
 * nobody's manually created it. checkTimeLogShiftConflict only sees rows that already
 * exist; this closes the gap where editing/creating today's shift into tomorrow can't be
 * validated against tomorrow's booking until tomorrow's log actually materializes.
 *
 * A block's projected interval mirrors what the generator would actually produce for that
 * date: skipped if the block wouldn't generate that day at all (inactive, auto-logs off,
 * a weekend day it doesn't include), and skipped if a real log already exists for that
 * (block, date) — that row is the source of truth and is covered by
 * checkTimeLogShiftConflict instead, since it may have been manually corrected away from
 * the block's default pattern.
 */
export async function checkFutureBlockShiftConflict({ excludeBlockId, vehicleId, operatorId, labourId, dateStr, intervalStart, intervalEnd }) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const prevDateStr = toLocalDateStr(new Date(y, m - 1, d - 1));
    const nextDateStr = toLocalDateStr(new Date(y, m - 1, d + 1));
    const candidateDates = [prevDateStr, dateStr, nextDateStr];
    const weekendNumbers = await getWeekendNumbers();

    const findConflict = async (column, resourceId) => {
        if (!resourceId) return null;
        const [blocks] = await dbq(`
            SELECT b.id, b.startDate, b.endDate,${EFFECTIVE_BLOCK_COLS},
                   a.id AS assignmentId, a.assignmentCode, c.companyName, p.name AS projectName,
                   (SELECT COUNT(*) FROM \`assignment_blocks\` b2 WHERE b2.assignmentId = b.assignmentId
                     AND (b2.startDate < b.startDate OR (b2.startDate = b.startDate AND b2.id <= b.id))) AS blockPosition
            FROM \`assignment_blocks\` b
            JOIN \`assignments\` a ON a.id = b.assignmentId
            ${PARENT_BLOCK_JOIN}
            LEFT JOIN \`customers\` c ON c.id = a.customerId
            LEFT JOIN \`projects\` p ON p.id = a.projectId
            WHERE b.\`${column}\` = ? AND b.id != ?
              AND b.status != 'STOPPED'
              AND b.enableAutoTimeLogs = 1
              AND a.status IN ('ACTIVE', 'DRAFT')
              ${column === "operatorId" ? `AND ${operatorLiveSql()}` : ""}
              AND b.startDate <= ? AND b.endDate >= ?
        `, [resourceId, excludeBlockId ?? -1, `${nextDateStr} 23:59:59`, `${prevDateStr} 00:00:00`]);

        for (const block of blocks || []) {
            const blockStartStr = toLocalDateStr(block.startDate);
            const blockEndStr = toLocalDateStr(block.endDate);
            const includeWeekends = !!block.includeWeekendsForAutoLogs;

            for (const candDate of candidateDates) {
                if (candDate < blockStartStr || candDate > blockEndStr) continue;
                if (!includeWeekends && weekendNumbers.includes(toLocalMidnight(candDate).getDay())) continue;

                const [existingRows] = await dbq(
                    `SELECT id FROM \`daily_time_logs\` WHERE assignmentBlockId = ? AND DATE(date) = ? LIMIT 1`,
                    [block.id, candDate]
                );
                if (existingRows?.length) continue;

                let start, end;
                if (block.isTimedShift) {
                    const interval = shiftInterval(candDate, block.shiftStartTime, block.shiftDurationHours);
                    start = interval.startAt;
                    end = interval.endAt;
                } else {
                    start = toLocalMidnight(candDate);
                    end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
                }

                if (intervalsOverlap(intervalStart, intervalEnd, start, end)) {
                    return { block, date: candDate };
                }
            }
        }
        return null;
    };

    const vehicleConflict = await findConflict("vehicleId", vehicleId);
    if (vehicleConflict) return { conflict: true, resourceType: "vehicle", ...vehicleConflict };
    const operatorConflict = await findConflict("operatorId", operatorId);
    if (operatorConflict) return { conflict: true, resourceType: "operator", ...operatorConflict };
    const labourConflict = await findConflict("labourTypeId", labourId);
    if (labourConflict) return { conflict: true, resourceType: "labourer", ...labourConflict };
    return { conflict: false };
}

/**
 * Per-day peak of committed quantity across `items` ({ startDate, endDate, quantity }) over the
 * requested range. Stock is a concurrent limit, not a running total: 6 booked in week A and 6
 * in week B never coexist, so a request spanning both only competes with the busiest single day.
 * Returns { peak, peakDay (yyyy-mm-dd | null), onPeakDay: items active that day }.
 */
export function peakQuantityInRange(rangeStart, rangeEnd, items) {
    const rs = toLocalMidnight(rangeStart);
    const re = toLocalMidnight(rangeEnd);
    const norm = (items || []).map(i => ({ item: i, s: toLocalMidnight(i.startDate), e: toLocalMidnight(i.endDate), q: Number(i.quantity) || 0 }));
    let peak = 0;
    let peakDay = null;
    let onPeakDay = [];
    for (let d = new Date(rs); d <= re; d.setDate(d.getDate() + 1)) {
        const active = norm.filter(n => n.s <= d && n.e >= d);
        const sum = active.reduce((acc, n) => acc + n.q, 0);
        if (sum > peak) {
            peak = sum;
            peakDay = toLocalDateStr(d);
            onPeakDay = active.map(n => n.item);
        }
    }
    return { peak, peakDay, onPeakDay };
}

// Shared tail of checkMaterialAvailability / checkLabourAvailability. `rows` are the committed
// DB blocks overlapping the range; `peers` are the other quantity blocks of the payload being
// saved (same assignment, same resource) — those replace the excluded assignment's DB rows, so
// two blocks inside one payload that together exceed stock on a shared day are caught too.
function summariseQuantityAvailability(total, rows, startDate, endDate, requestedQty, peers) {
    const contributors = (rows || []).map(r => ({
        assignmentId: r.assignmentId,
        assignmentBlockId: r.blockId,
        blockPosition: r.blockPosition,
        assignmentCode: r.assignmentCode,
        customer: r.companyName || "Internal",
        project: r.projectName || "N/A",
        quantity: Number(r.quantity) || 0,
        startDate: r.startDate,
        endDate: r.endDate,
    }));
    const peerItems = (peers || []).map(p => ({
        assignmentCode: "this assignment",
        customer: "",
        project: p.source || "another block in this assignment",
        blockPosition: null,
        quantity: Number(p.quantity) || 0,
        startDate: p.startDate,
        endDate: p.endDate,
    }));
    const { peak, onPeakDay } = peakQuantityInRange(startDate, endDate, [...contributors, ...peerItems]);
    const available = Math.max(0, total - peak);
    return {
        available: available >= requestedQty,
        totalQuantity: total,
        committedQuantity: peak,
        availableQuantity: available,
        // Only the bookings that actually collide on the busiest day, for the error breakdown.
        contributors: onPeakDay,
    };
}

export async function checkMaterialAvailability(materialId, startDate, endDate, requestedQty, excludeAssignmentId = null, peers = []) {
    const [mRows] = await dbq("SELECT totalQuantity FROM `materials` WHERE id = ? LIMIT 1", [materialId]);
    if (!mRows?.[0]) return { available: false, totalQuantity: 0, committedQuantity: 0, availableQuantity: 0 };
    const total = Number(mRows[0].totalQuantity);

    const params = [materialId, endDate, startDate];
    if (excludeAssignmentId) params.push(excludeAssignmentId);

    const [rows] = await dbq(`
        SELECT b.id AS blockId, b.quantity, a.id AS assignmentId, a.assignmentCode, c.companyName, p.name AS projectName,
               b.startDate, b.endDate,
               (SELECT COUNT(*) FROM \`assignment_blocks\` b2 WHERE b2.assignmentId = b.assignmentId
                 AND (b2.startDate < b.startDate OR (b2.startDate = b.startDate AND b2.id <= b.id))) AS blockPosition
        FROM \`assignment_blocks\` b
        JOIN \`assignments\` a ON a.id = b.assignmentId
        LEFT JOIN \`customers\` c ON c.id = a.customerId
        LEFT JOIN \`projects\` p ON p.id = a.projectId
        WHERE b.materialId = ?
          AND b.blockType = 'MATERIAL'
          AND b.status != 'STOPPED'
          AND a.status IN ('ACTIVE', 'DRAFT')
          AND b.startDate <= ? AND b.endDate >= ?
          ${excludeAssignmentId ? "AND a.id != ?" : ""}
    `, params);

    return summariseQuantityAvailability(total, rows, startDate, endDate, requestedQty, peers);
}

export async function checkLabourAvailability(labourTypeId, startDate, endDate, requestedQty, excludeAssignmentId = null, peers = []) {
    const [lRows] = await dbq("SELECT totalQuantity FROM `labours` WHERE id = ? LIMIT 1", [labourTypeId]);
    if (!lRows?.[0]) return { available: false, totalQuantity: 0, committedQuantity: 0, availableQuantity: 0 };
    const total = Number(lRows[0].totalQuantity);

    const params = [labourTypeId, endDate, startDate];
    if (excludeAssignmentId) params.push(excludeAssignmentId);

    const [rows] = await dbq(`
        SELECT b.id AS blockId, b.quantity, a.id AS assignmentId, a.assignmentCode, c.companyName, p.name AS projectName,
               b.startDate, b.endDate,
               (SELECT COUNT(*) FROM \`assignment_blocks\` b2 WHERE b2.assignmentId = b.assignmentId
                 AND (b2.startDate < b.startDate OR (b2.startDate = b.startDate AND b2.id <= b.id))) AS blockPosition
        FROM \`assignment_blocks\` b
        JOIN \`assignments\` a ON a.id = b.assignmentId
        LEFT JOIN \`customers\` c ON c.id = a.customerId
        LEFT JOIN \`projects\` p ON p.id = a.projectId
        WHERE b.labourTypeId = ?
          AND b.blockType = 'LABOUR'
          AND b.status != 'STOPPED'
          AND a.status IN ('ACTIVE', 'DRAFT')
          AND b.startDate <= ? AND b.endDate >= ?
          ${excludeAssignmentId ? "AND a.id != ?" : ""}
    `, params);

    return summariseQuantityAvailability(total, rows, startDate, endDate, requestedQty, peers);
}

export function dateRangesOverlap(aStart, aEnd, bStart, bEnd) {
    return toLocalMidnight(aStart) <= toLocalMidnight(bEnd) && toLocalMidnight(bStart) <= toLocalMidnight(aEnd);
}

// Sibling timed-shift blocks for the same vehicle/operator must agree on
// "Include Weekends" wherever their calendar date ranges overlap — two shifts
// of the same resource on the same days represent one deployment period, and
// a Saturday can't correctly generate a DTL for one shift but not the other.
// Deliberately uses plain date-range overlap (not shift-time-aware), and
// runs independent of checkVehicleAvailability/checkOperatorAvailability
// above: two shifts legitimately sharing a day without overlapping hours is
// the whole point of timed shifts, so they'd never reach that function's
// conflict list — this check exists precisely for that non-conflicting case.
async function checkTimedShiftWeekendConsistency(type, id, startDate, endDate, includeWeekends, excludeAssignmentId) {
    const column = type === "VEHICLE" ? "vehicleId" : type === "LABOUR_PERSON" ? "labourTypeId" : "operatorId";
    const params = [id];
    if (excludeAssignmentId) params.push(excludeAssignmentId);

    const [blocks] = await dbq(`
        SELECT b.startDate, b.endDate, b.includeWeekendsForAutoLogs, a.id AS assignmentId, a.assignmentCode
        FROM \`assignment_blocks\` b
        JOIN \`assignments\` a ON a.id = b.assignmentId
        WHERE b.${column} = ? AND b.isTimedShift = 1
          ${type === "LABOUR_PERSON" ? "AND b.blockType = 'LABOUR'" : ""}
          AND b.status != 'STOPPED' AND a.status IN ('ACTIVE', 'DRAFT')
          ${type === "OPERATOR" ? `AND ${operatorLiveSql()}` : ""}
          ${excludeAssignmentId ? "AND a.id != ?" : ""}
    `, params);

    for (const block of blocks || []) {
        if (!dateRangesOverlap(startDate, endDate, block.startDate, block.endDate)) continue;
        const existingFlag = !!block.includeWeekendsForAutoLogs;
        if (existingFlag !== !!includeWeekends) {
            throw new AppError(
                `Weekend setting mismatch: another timed-shift block for this ${type.toLowerCase()} (${block.assignmentCode}, ${new Date(block.startDate).toLocaleDateString()} to ${new Date(block.endDate).toLocaleDateString()}) has "Include Weekends" set to ${existingFlag ? "Yes" : "No"}. All shifts for the same resource on overlapping dates must use the same weekend setting.`,
                409
            );
        }
    }
}

/**
 * Locks the vehicle/operator/material/labour rows referenced by `blocks` inside
 * transaction `tx` (SELECT ... FOR UPDATE), in a fixed id order to avoid deadlocks.
 *
 * Must be called BEFORE `validateAssignmentBlocks` inside the same DB transaction
 * that performs the resulting INSERT/UPDATE. Availability checks otherwise run as
 * plain (non-locking) reads against the ambient pool: two concurrent requests can
 * both see a resource as "available" before either commits, double-booking it
 * (TOCTOU). Locking these rows first serializes concurrent create/update requests
 * per resource, so by the time this transaction reads availability, any
 * conflicting booking made by a request that got here first is already committed
 * and visible.
 */
export async function lockAssignmentResources(tx, blocks) {
    const vehicleIds = new Set();
    const operatorIds = new Set();
    const materialIds = new Set();
    const labourIds = new Set();

    const collect = (b) => {
        if (!b) return;
        if (b.vehicleId) vehicleIds.add(Number(b.vehicleId));
        if (b.operatorId) operatorIds.add(Number(b.operatorId));
        if (b.materialId) materialIds.add(Number(b.materialId));
        if (b.labourTypeId) labourIds.add(Number(b.labourTypeId));
    };

    for (const block of blocks || []) {
        collect(block);
        for (const child of block.detourChildren || []) collect(child);
    }

    const lockRows = async (table, ids) => {
        if (ids.size === 0) return;
        const sorted = [...ids].sort((a, b) => a - b);
        await tx.execute(
            `SELECT id FROM \`${table}\` WHERE id IN (${sorted.map(() => "?").join(",")}) ORDER BY id FOR UPDATE`,
            sorted
        );
    };

    await lockRows("vehicles", vehicleIds);
    await lockRows("operators", operatorIds);
    await lockRows("materials", materialIds);
    await lockRows("labours", labourIds);
}

/**
 * Extracts the { shiftStartTime, shiftDurationHours } shift pattern from a
 * block (or detour child), or null if it's a legacy date-only block/child.
 * Detour children don't carry their own shift fields — they share the
 * parent detour block's date range, so they share its shift pattern too.
 */
function shiftOptionsFor(block) {
    if (!block?.isTimedShift) return null;
    return { shiftStartTime: block.shiftStartTime, shiftDurationHours: block.shiftDurationHours };
}

// Pass the caller's transaction connection as `tx` to run every availability read on it (see
// withAvailabilityExecutor) — the row locks from lockAssignmentResources(tx, ...) are held there.
export function validateAssignmentBlocks(blocks, excludeAssignmentId = null, tx = null) {
    return withAvailabilityExecutor(tx, () => validateAssignmentBlocksImpl(blocks, excludeAssignmentId));
}

async function validateAssignmentBlocksImpl(blocks, excludeAssignmentId = null) {
    const weekendNumbers = await getWeekendNumbers();
    const allocations = [];
    const quantityAllocations = [];

    // The server decides quantity vs person from the referenced labour ROW (never from the
    // live global setting or the client payload), so an old quantity block stays a quantity
    // block after the global mode is switched.
    const labourIdsInPayload = new Set();
    for (const b of blocks) {
        if (b.blockType === "LABOUR" && b.labourTypeId) labourIdsInPayload.add(Number(b.labourTypeId));
        for (const c of b.detourChildren || []) {
            if (c.blockType === "LABOUR" && c.labourTypeId) labourIdsInPayload.add(Number(c.labourTypeId));
        }
    }
    const labourModeById = new Map();
    if (labourIdsInPayload.size) {
        const ids = [...labourIdsInPayload];
        const [mRows] = await dbq(
            `SELECT id, labourMode FROM \`labours\` WHERE id IN (${ids.map(() => "?").join(",")})`,
            ids
        );
        for (const r of mRows || []) labourModeById.set(Number(r.id), r.labourMode === "PERSON" ? "PERSON" : "QUANTITY");
    }
    const isPersonLabourId = (id) => labourModeById.get(Number(id)) === "PERSON";

    // Collect all allocations and check required fields
    for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
        const block = blocks[blockIndex];
        const blockType = block.blockType || "VEHICLE";
        // Stopped/completed blocks no longer hold a live claim on their resource —
        // exclude them from conflict checks (mirrors checkVehicleAvailability's own
        // `status != 'STOPPED'` filter on the DB side). Required-field checks below
        // still run regardless of status.
        const isInactiveBlock = block.status === "STOPPED" || block.status === "COMPLETED";

        if (blockType === "DETOUR") {
            const children = block.detourChildren || [];
            if (children.length === 0) {
                throw new AppError(`Detour Service #${blockIndex + 1} must have at least one resource slot.`, 400);
            }

            for (let childIndex = 0; childIndex < children.length; childIndex++) {
                const child = children[childIndex];
                const childType = child.blockType;

                if (childType === "VEHICLE") {
                    if (!child.vehicleId) {
                        throw new AppError(`Resource selection is required: Detour Service #${blockIndex + 1} slot #${childIndex + 1} (Vehicle) has no vehicle selected.`, 400);
                    }
                    if (!isInactiveBlock) allocations.push({
                        type: "VEHICLE",
                        id: Number(child.vehicleId),
                        startDate: block.startDate,
                        endDate: block.endDate,
                        includeWeekends: child.includeWeekendsForAutoLogs || block.includeWeekendsForAutoLogs || false,
                        shiftOptions: shiftOptionsFor(block),
                        source: `Detour Service #${blockIndex + 1} -> Vehicle Slot #${childIndex + 1}`
                    });
                    if (child.withOperator) {
                        if (!child.operatorId) {
                            throw new AppError(`Resource selection is required: Detour Service #${blockIndex + 1} slot #${childIndex + 1} (Vehicle with Operator) has no operator selected.`, 400);
                        }
                        if (!isInactiveBlock) allocations.push({
                            type: "OPERATOR",
                            id: Number(child.operatorId),
                            startDate: block.startDate,
                            endDate: block.endDate,
                            includeWeekends: child.includeWeekendsForAutoLogs || block.includeWeekendsForAutoLogs || false,
                            shiftOptions: shiftOptionsFor(block),
                            source: `Detour Service #${blockIndex + 1} -> Operator in Vehicle Slot #${childIndex + 1}`
                        });
                    }
                } else if (childType === "OPERATOR") {
                    if (!child.operatorId) {
                        throw new AppError(`Resource selection is required: Detour Service #${blockIndex + 1} slot #${childIndex + 1} (Operator) has no operator selected.`, 400);
                    }
                    if (!isInactiveBlock) allocations.push({
                        type: "OPERATOR",
                        id: Number(child.operatorId),
                        startDate: block.startDate,
                        endDate: block.endDate,
                        includeWeekends: child.includeWeekendsForAutoLogs || block.includeWeekendsForAutoLogs || false,
                        shiftOptions: shiftOptionsFor(block),
                        source: `Detour Service #${blockIndex + 1} -> Operator Slot #${childIndex + 1}`
                    });
                } else if (childType === "MATERIAL") {
                    if (!child.materialId) {
                        throw new AppError(`Resource selection is required: Detour Service #${blockIndex + 1} slot #${childIndex + 1} (Material) has no material selected.`, 400);
                    }
                    if (!isInactiveBlock) quantityAllocations.push({
                        type: "MATERIAL",
                        id: Number(child.materialId),
                        startDate: block.startDate,
                        endDate: block.endDate,
                        quantity: Number(child.quantity) || 0,
                        source: `Detour Service #${blockIndex + 1} -> Material Slot #${childIndex + 1}`
                    });
                } else if (childType === "LABOUR") {
                    if (!child.labourTypeId) {
                        throw new AppError(`Resource selection is required: Detour Service #${blockIndex + 1} slot #${childIndex + 1} (Labour) has no labour type selected.`, 400);
                    }
                    if (isPersonLabourId(child.labourTypeId)) {
                        if (!isInactiveBlock) allocations.push({
                            type: "LABOUR",
                            person: true,
                            id: Number(child.labourTypeId),
                            startDate: block.startDate,
                            endDate: block.endDate,
                            includeWeekends: child.includeWeekendsForAutoLogs || block.includeWeekendsForAutoLogs || false,
                            shiftOptions: shiftOptionsFor(block),
                            source: `Detour Service #${blockIndex + 1} -> Labour Slot #${childIndex + 1}`
                        });
                    } else if (!isInactiveBlock) quantityAllocations.push({
                        type: "LABOUR",
                        id: Number(child.labourTypeId),
                        startDate: block.startDate,
                        endDate: block.endDate,
                        quantity: Number(child.quantity) || 0,
                        source: `Detour Service #${blockIndex + 1} -> Labour Slot #${childIndex + 1}`
                    });
                }
            }
        } else if (blockType === "VEHICLE") {
            if (!block.vehicleId) {
                throw new AppError(`Resource selection is required: Vehicle Block #${blockIndex + 1} has no vehicle selected.`, 400);
            }
            if (!isInactiveBlock) allocations.push({
                type: "VEHICLE",
                id: Number(block.vehicleId),
                startDate: block.startDate,
                endDate: block.endDate,
                includeWeekends: block.includeWeekendsForAutoLogs || false,
                shiftOptions: shiftOptionsFor(block),
                source: `Vehicle Block #${blockIndex + 1}`
            });
            if (block.withOperator) {
                if (!block.operatorId) {
                    throw new AppError(`Resource selection is required: Vehicle Block #${blockIndex + 1} (With Operator) has no operator selected.`, 400);
                }
                if (!isInactiveBlock) allocations.push({
                    type: "OPERATOR",
                    id: Number(block.operatorId),
                    startDate: block.startDate,
                    endDate: block.endDate,
                    includeWeekends: block.includeWeekendsForAutoLogs || false,
                    shiftOptions: shiftOptionsFor(block),
                    source: `Operator in Vehicle Block #${blockIndex + 1}`
                });
            }
        } else if (blockType === "OPERATOR") {
            if (!block.operatorId) {
                throw new AppError(`Resource selection is required: Operator Block #${blockIndex + 1} has no operator selected.`, 400);
            }
            if (!isInactiveBlock) allocations.push({
                type: "OPERATOR",
                id: Number(block.operatorId),
                startDate: block.startDate,
                endDate: block.endDate,
                includeWeekends: block.includeWeekendsForAutoLogs || false,
                shiftOptions: shiftOptionsFor(block),
                source: `Operator Block #${blockIndex + 1}`
            });
        } else if (blockType === "MATERIAL") {
            if (!block.materialId) {
                throw new AppError(`Resource selection is required: Material Block #${blockIndex + 1} has no material selected.`, 400);
            }
            if (!isInactiveBlock) quantityAllocations.push({
                type: "MATERIAL",
                id: Number(block.materialId),
                startDate: block.startDate,
                endDate: block.endDate,
                quantity: Number(block.quantity) || 0,
                source: `Material Block #${blockIndex + 1}`
            });
        } else if (blockType === "LABOUR") {
            if (!block.labourTypeId) {
                throw new AppError(`Resource selection is required: Labour Block #${blockIndex + 1} has no labour type selected.`, 400);
            }
            if (isPersonLabourId(block.labourTypeId)) {
                if (!isInactiveBlock) allocations.push({
                    type: "LABOUR",
                    person: true,
                    id: Number(block.labourTypeId),
                    startDate: block.startDate,
                    endDate: block.endDate,
                    includeWeekends: block.includeWeekendsForAutoLogs || false,
                    shiftOptions: shiftOptionsFor(block),
                    source: `Labour Block #${blockIndex + 1}`
                });
            } else if (!isInactiveBlock) quantityAllocations.push({
                type: "LABOUR",
                id: Number(block.labourTypeId),
                startDate: block.startDate,
                endDate: block.endDate,
                quantity: Number(block.quantity) || 0,
                source: `Labour Block #${blockIndex + 1}`
            });
        }
    }

    // 1. Check double booking / duplicate conflicts inside the payload itself (Internal Overlap Check)
    for (let i = 0; i < allocations.length; i++) {
        const a = allocations[i];

        for (let j = i + 1; j < allocations.length; j++) {
            const b = allocations[j];
            if (a.type === b.type && a.id === b.id && !!a.person === !!b.person) {
                if (allocationsOverlap(a, b, weekendNumbers)) {
                    // Both legacy (date-only): keep the original exact-dates message. Either
                    // side timed: dates alone don't tell the whole story (a shift can share a
                    // day with another shift without conflicting), so use a generic message.
                    if (!a.shiftOptions && !b.shiftOptions) {
                        const aDates = generateDateSet(a.startDate, a.endDate, a.includeWeekends, weekendNumbers);
                        const bDates = generateDateSet(b.startDate, b.endDate, b.includeWeekends, weekendNumbers);
                        const overlap = [...aDates].filter(d => bDates.has(d));
                        throw new AppError(`Double Booking Conflict inside this assignment: The ${a.type.toLowerCase()} is selected for both "${a.source}" and "${b.source}" with overlapping dates on: ${overlap.join(', ')}.`, 409);
                    }
                    throw new AppError(`Double Booking Conflict inside this assignment: The ${a.type.toLowerCase()} is selected for both "${a.source}" and "${b.source}" with overlapping shift times.`, 409);
                }

                if (a.shiftOptions && b.shiftOptions && dateRangesOverlap(a.startDate, a.endDate, b.startDate, b.endDate)) {
                    if (!!a.includeWeekends !== !!b.includeWeekends) {
                        throw new AppError(`Weekend setting mismatch: "${a.source}" and "${b.source}" are shifts for the same ${a.type.toLowerCase()} on overlapping dates but disagree on "Include Weekends". All shifts for the same resource on overlapping dates must use the same weekend setting.`, 409);
                    }
                }
            }
        }
    }

    // 2. Check overlap conflicts against the Database (External check)
    for (const a of allocations) {
        if (a.type === "VEHICLE") {
            const check = await checkVehicleAvailability(a.id, a.startDate, a.endDate, a.includeWeekends, excludeAssignmentId, a.shiftOptions);
            if (!check.available) {
                const conf = check.conflicts[0];
                if (!conf) throw await inactiveResourceError("VEHICLE", a.id, a.source);
                throw new AppError(`Double Booking Conflict: Vehicle is already active/assigned to another assignment (${conf.assignmentCode}, Project: ${conf.project}, Customer: ${conf.customer}, Block #${conf.blockPosition}) during the period ${new Date(conf.startDate).toLocaleDateString()} to ${new Date(conf.endDate).toLocaleDateString()}.`, 409);
            }
            if (a.shiftOptions) {
                await checkTimedShiftWeekendConsistency("VEHICLE", a.id, a.startDate, a.endDate, a.includeWeekends, excludeAssignmentId);
            }
        } else if (a.type === "LABOUR" && a.person) {
            const check = await checkLabourPersonAvailability(a.id, a.startDate, a.endDate, a.includeWeekends, excludeAssignmentId, a.shiftOptions);
            if (!check.available) {
                const conf = check.conflicts[0];
                if (!conf) throw await inactiveResourceError("LABOUR", a.id, a.source);
                throw new AppError(`Double Booking Conflict: Labourer is already active/assigned to another assignment (${conf.assignmentCode}, Project: ${conf.project}, Customer: ${conf.customer}, Block #${conf.blockPosition}) during the period ${new Date(conf.startDate).toLocaleDateString()} to ${new Date(conf.endDate).toLocaleDateString()}.`, 409);
            }
            if (a.shiftOptions) {
                await checkTimedShiftWeekendConsistency("LABOUR_PERSON", a.id, a.startDate, a.endDate, a.includeWeekends, excludeAssignmentId);
            }
        } else if (a.type === "OPERATOR") {
            const check = await checkOperatorAvailability(a.id, a.startDate, a.endDate, a.includeWeekends, excludeAssignmentId, a.shiftOptions);
            if (!check.available) {
                const conf = check.conflicts[0];
                if (!conf) throw await inactiveResourceError("OPERATOR", a.id, a.source);
                throw new AppError(`Double Booking Conflict: Operator is already active/assigned to another assignment (${conf.assignmentCode}, Project: ${conf.project}, Customer: ${conf.customer}, Block #${conf.blockPosition}) during the period ${new Date(conf.startDate).toLocaleDateString()} to ${new Date(conf.endDate).toLocaleDateString()}.`, 409);
            }
            if (a.shiftOptions) {
                await checkTimedShiftWeekendConsistency("OPERATOR", a.id, a.startDate, a.endDate, a.includeWeekends, excludeAssignmentId);
            }
        }
    }

    // 3. Check quantity availability for material/labour allocations against the Database
    // Other quantity blocks of the SAME payload for the same resource count toward each check
    // (per-day peak), so two blocks that together exceed stock on a shared day are rejected.
    const peersOf = (q) => quantityAllocations.filter(o => o !== q && o.type === q.type && o.id === q.id);
    const describeContributor = (c) => c.blockPosition == null
        ? `${c.quantity} on ${c.project}`
        : `${c.quantity} on ${c.assignmentCode} (${c.project}, ${c.customer}, block #${c.blockPosition})`;
    for (const q of quantityAllocations) {
        if (q.type === "MATERIAL") {
            const check = await checkMaterialAvailability(q.id, q.startDate, q.endDate, q.quantity, excludeAssignmentId, peersOf(q));
            if (!check.available) {
                const breakdown = (check.contributors || [])
                    .map(describeContributor)
                    .join("; ");
                throw new AppError(`Insufficient Material Quantity: ${q.source} requests ${q.quantity}, but only ${check.availableQuantity} of ${check.totalQuantity} total is available on its busiest day in this period${breakdown ? ` — already committed: ${breakdown}` : ""}.`, 409);
            }
        } else if (q.type === "LABOUR") {
            const check = await checkLabourAvailability(q.id, q.startDate, q.endDate, q.quantity, excludeAssignmentId, peersOf(q));
            if (!check.available) {
                const breakdown = (check.contributors || [])
                    .map(describeContributor)
                    .join("; ");
                throw new AppError(`Insufficient Labour Quantity: ${q.source} requests ${q.quantity}, but only ${check.availableQuantity} of ${check.totalQuantity} total is available on its busiest day in this period${breakdown ? ` — already committed: ${breakdown}` : ""}.`, 409);
            }
        }
    }
}
