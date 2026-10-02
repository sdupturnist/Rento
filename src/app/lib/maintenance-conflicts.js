import { dbTenant } from "@/app/lib/db";
import { toLocalDateStr } from "@/app/lib/date-utils";

const TERMINAL_STATUSES = new Set(["COMPLETED", "CANCELLED"]);

/**
 * The calendar window a maintenance record takes the vehicle out of service for, or null when
 * the record is finished (COMPLETED/CANCELLED) and so can't conflict with anything.
 * Dates are yyyy-mm-dd strings. An open-ended IN_PROGRESS record covers at least today.
 */
export function maintenanceConflictWindow({ status, startDate, endDate }, now = new Date()) {
    if (!status || TERMINAL_STATUSES.has(status) || !startDate) return null;
    const start = toLocalDateStr(startDate);
    let end = endDate ? toLocalDateStr(endDate) : start;
    if (!endDate && status === "IN_PROGRESS") {
        const today = toLocalDateStr(now);
        if (today > end) end = today;
    }
    if (end < start) end = start;
    return { start, end };
}

/**
 * True when a maintenance edit/status change needs the assignment-conflict check: the record is
 * (or becomes) live AND its status or dates actually changed — a description-only edit of a record
 * that already coexists with an assignment must not start failing.
 */
export function maintenanceNeedsConflictCheck(existing, next) {
    if (!maintenanceConflictWindow(next)) return false;
    const day = (d) => (d ? toLocalDateStr(d) : null);
    return existing.status !== next.status
        || day(existing.startDate) !== day(next.startDate)
        || day(existing.endDate) !== day(next.endDate);
}

/** First ACTIVE/DRAFT assignment block holding `vehicleId` during [start, end] (yyyy-mm-dd), or null. */
export async function findMaintenanceAssignmentConflict(vehicleId, start, end) {
    const [rows] = await dbTenant(`
        SELECT b.id AS blockId, a.id AS assignmentId, a.assignmentCode
        FROM \`assignment_blocks\` b
        JOIN \`assignments\` a ON a.id = b.assignmentId
        WHERE b.vehicleId = ?
          AND b.status != 'STOPPED'
          AND a.status IN ('ACTIVE', 'DRAFT')
          AND DATE(b.startDate) <= ? AND DATE(b.endDate) >= ?
        LIMIT 1
    `, [vehicleId, end, start]);
    return rows?.[0] || null;
}

export function maintenanceConflictMessage(conflict) {
    return `Cannot schedule maintenance. Vehicle is booked in assignment ${conflict.assignmentCode} during this period. Stop or move the assignment block first.`;
}
