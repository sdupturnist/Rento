import { dbTenant } from "@/app/lib/db";
import { AppError } from "@/app/lib/errors";
import { toLocalDateStr } from "@/app/lib/date-utils";
import { timesheetCoversAssignmentSql } from "@/app/lib/timesheet-helpers";
import { resolveDayHourLimits, findPlannedOvertimeOverflow } from "@/app/lib/hour-split";

/**
 * Shared guards for assignment / time-log writes that must never touch data already frozen
 * into an approved or invoiced timesheet.
 *
 * A daily_time_logs row has no FK to timesheets — it belongs to a timesheet by scope
 * (isInternal + customerId + projectId) and by its date falling inside the timesheet period,
 * the same matching findBlockingTimesheet() (timesheet-helpers.js) and generate/route.js use.
 * LOCKED_LOG_SQL is that rule as an EXISTS fragment so it can be dropped into DELETE/SELECT.
 */
export function lockedLogSql(alias = "l", { anyStatus = false } = {}) {
    return `EXISTS (
        SELECT 1 FROM \`timesheets\` lt
        WHERE lt.isInternal = IFNULL(${alias}.isInternal, 0)
          AND lt.customerId <=> ${alias}.customerId
          AND lt.projectId <=> ${alias}.projectId
          AND DATE(lt.periodStart) <= DATE(${alias}.date) AND DATE(lt.periodEnd) >= DATE(${alias}.date)
          AND ${timesheetCoversAssignmentSql("lt", `${alias}.assignmentId`)}
          ${anyStatus ? "" : "AND (lt.approvedAt IS NOT NULL OR lt.status = 'INVOICED')"}
    )`;
}

/** yyyy-mm-dd string compare: is `dateStr` within [startStr, endStr] inclusive? */
export function isDateWithinRange(dateStr, startStr, endStr) {
    return dateStr >= startStr && dateStr <= endStr;
}

/**
 * Builds the human-readable reason an assignment can't be deleted, or null when it can.
 * Rule (owner): if anything references it, it cannot be deleted. Only unreferenced draft logs
 * are fine to cascade away.
 */
export function buildAssignmentDeleteMessage({ status, timesheetCodes = [], invoiceNumbers = [], lockedTimesheetCodes = [], expenseCodes = [], expenseCount }) {
    const reasons = [];
    if (status === "COMPLETED") reasons.push("it is COMPLETED");
    if (timesheetCodes.length > 0) reasons.push(`it is referenced by timesheet(s) ${timesheetCodes.join(", ")}`);
    if (invoiceNumbers.length > 0) reasons.push(`it is billed on invoice(s) ${invoiceNumbers.join(", ")}`);
    const extraLocked = lockedTimesheetCodes.filter(c => !timesheetCodes.includes(c));
    if (extraLocked.length > 0) reasons.push(`its time logs are part of approved/invoiced timesheet(s) ${extraLocked.join(", ")}`);
    const totalExpenses = Math.max(Number(expenseCount) || 0, expenseCodes.length);
    if (totalExpenses > 0) {
        const more = totalExpenses - expenseCodes.length;
        const list = expenseCodes.length > 0 ? ` (${expenseCodes.join(", ")}${more > 0 ? ` and ${more} more` : ""})` : "";
        reasons.push(`${totalExpenses} expense(s) reference it${list}`);
    }
    if (reasons.length === 0) return null;
    return `Cannot delete this assignment: ${reasons.join("; ")}. Remove those references first (or keep the assignment).`;
}

export async function getAssignmentDeleteBlocker(assignmentId, status, executor = dbTenant) {
    const run = (sql, params) => (typeof executor === "function" ? executor(sql, params) : executor.execute(sql, params));

    const [tsRows] = await run(
        `SELECT DISTINCT t.id, t.timesheetCode
         FROM \`timesheet_assignments\` ta
         JOIN \`timesheets\` t ON t.id = ta.timesheetId
         WHERE ta.assignmentId = ?`,
        [assignmentId]
    );
    const timesheetIds = (tsRows || []).map(r => r.id);
    const timesheetCodes = (tsRows || []).map(r => r.timesheetCode);

    let invoiceNumbers = [];
    if (timesheetIds.length > 0) {
        const ph = timesheetIds.map(() => "?").join(",");
        const [invRows] = await run(
            `SELECT DISTINCT i.invoiceNumber
             FROM \`invoices\` i
             LEFT JOIN \`invoice_timesheets\` it ON it.invoiceId = i.id
             WHERE i.timesheetId IN (${ph}) OR it.timesheetId IN (${ph})`,
            [...timesheetIds, ...timesheetIds]
        );
        invoiceNumbers = (invRows || []).map(r => r.invoiceNumber);
    }

    // Timesheet lines that point straight at one of this assignment's blocks (the literal
    // "time log linked to a timesheet line" reference).
    // The column is added lazily (ensureTimesheetLineColumns), so tolerate DBs that don't have it yet.
    let lineRows = [];
    try {
        [lineRows] = await run(
            `SELECT DISTINCT t.timesheetCode
             FROM \`timesheet_lines\` tl
             JOIN \`timesheets\` t ON t.id = tl.timesheetId
             JOIN \`assignment_blocks\` b ON b.id = tl.assignmentBlockId
             WHERE b.assignmentId = ?
             LIMIT 10`,
            [assignmentId]
        );
    } catch (err) {
        if (err?.code !== "ER_BAD_FIELD_ERROR") throw err;
    }
    for (const r of lineRows || []) {
        if (!timesheetCodes.includes(r.timesheetCode)) timesheetCodes.push(r.timesheetCode);
    }

    // Logs whose date/scope falls in an approved/invoiced timesheet even if the
    // timesheet_assignments link is missing (older timesheets).
    const [lockedRows] = await run(
        `SELECT DISTINCT t.timesheetCode
         FROM \`daily_time_logs\` l
         JOIN \`timesheets\` t ON t.isInternal = IFNULL(l.isInternal, 0)
          AND t.customerId <=> l.customerId AND t.projectId <=> l.projectId
          AND DATE(t.periodStart) <= DATE(l.date) AND DATE(t.periodEnd) >= DATE(l.date)
          AND ${timesheetCoversAssignmentSql("t", "l.assignmentId")}
          AND (t.approvedAt IS NOT NULL OR t.status = 'INVOICED')
         WHERE l.assignmentId = ?
         LIMIT 10`,
        [assignmentId]
    );
    const lockedTimesheetCodes = (lockedRows || []).map(r => r.timesheetCode);

    // expenses.assignmentId is ON DELETE SET NULL, which would silently detach the expense —
    // owner rule: an assignment referenced by any expense must not be deleted.
    const [[expCountRow] = []] = await run(
        `SELECT COUNT(*) AS cnt FROM \`expenses\` WHERE assignmentId = ?`,
        [assignmentId]
    );
    const expenseCount = Number(expCountRow?.cnt) || 0;
    let expenseCodes = [];
    if (expenseCount > 0) {
        const [expRows] = await run(
            `SELECT expenseCode FROM \`expenses\` WHERE assignmentId = ? ORDER BY id LIMIT 10`,
            [assignmentId]
        );
        expenseCodes = (expRows || []).map(r => r.expenseCode);
    }

    return buildAssignmentDeleteMessage({ status, timesheetCodes, invoiceNumbers, lockedTimesheetCodes, expenseCodes, expenseCount });
}

/** Timesheet codes that freeze any time log belonging to the given assignment blocks (empty = safe to delete them). */
export async function findLockedLogTimesheetsForBlocks(executor, blockIds, { anyStatus = true } = {}) {
    if (!blockIds || blockIds.length === 0) return [];
    const ph = blockIds.map(() => "?").join(",");
    const [rows] = await executor.execute(
        `SELECT DISTINCT t.timesheetCode
         FROM \`daily_time_logs\` l
         JOIN \`timesheets\` t ON t.isInternal = IFNULL(l.isInternal, 0)
          AND t.customerId <=> l.customerId AND t.projectId <=> l.projectId
          AND DATE(t.periodStart) <= DATE(l.date) AND DATE(t.periodEnd) >= DATE(l.date)
          AND ${timesheetCoversAssignmentSql("t", "l.assignmentId")}
          ${anyStatus ? "" : "AND (t.approvedAt IS NOT NULL OR t.status = 'INVOICED')"}
         WHERE l.assignmentBlockId IN (${ph})
         LIMIT 10`,
        blockIds
    );
    return (rows || []).map(r => r.timesheetCode);
}

/**
 * After an assignment save shrinks its (or a block's) dates, drop only the AUTO-GENERATED,
 * never-edited logs that now fall outside their OWN block's range (or the assignment range for
 * block-less logs). Manually edited logs (autoGenerated = 0) and anything inside an
 * approved/invoiced timesheet are never deleted.
 */
export async function trimAutoLogsOutsideRanges(assignmentId, assignmentStart, assignmentEnd, executor = dbTenant) {
    const run = (sql, params) => (typeof executor === "function" ? executor(sql, params) : executor.execute(sql, params));
    return run(
        `DELETE l FROM \`daily_time_logs\` l
         LEFT JOIN \`assignment_blocks\` b ON b.id = l.assignmentBlockId
         WHERE l.assignmentId = ? AND l.autoGenerated = 1
           AND (
                (b.id IS NOT NULL AND (DATE(l.date) < DATE(b.startDate) OR DATE(l.date) > DATE(b.endDate)))
             OR (b.id IS NULL AND (DATE(l.date) < DATE(?) OR DATE(l.date) > DATE(?)))
           )
           AND NOT ${lockedLogSql("l", { anyStatus: true })}`,
        [assignmentId, assignmentStart, assignmentEnd]
    );
}

/**
 * Message for logs that make a mid-block split (replace vehicle / change operator) unsafe, or
 * null. `rows` are { date, autoGenerated, isLocked } for the original block's logs on/after the
 * split date. Locked (approved/invoiced timesheet) and manually entered/edited logs can't be
 * silently re-attributed to the new segment, so the split is refused instead of double-billing.
 */
export function describeSplitLogBlockers(rows) {
    const locked = (rows || []).filter(r => Number(r.isLocked) === 1);
    const manual = (rows || []).filter(r => Number(r.isLocked) !== 1 && !Number(r.autoGenerated));
    const fmt = (list) => list.map(r => toLocalDateStr(r.date)).join(", ");
    if (locked.length > 0) {
        return `Cannot split this block: its time logs on ${fmt(locked)} are part of an approved/invoiced timesheet.`;
    }
    if (manual.length > 0) {
        return `Cannot split this block: manually entered/edited time logs exist on or after the change date (${fmt(manual)}). Delete or adjust them first so the swap day is not billed twice.`;
    }
    return null;
}

/**
 * Hands the original block's auto-generated logs dated on/after `fromDate` over to the new
 * split segment (`toBlockId`) by running `setSql` (e.g. "vehicleId = ?, resourceNameSnapshot = ?")
 * on them. Without this the old block keeps its swap-day (and later) logs while the new block
 * generates its own for the same day — the swap day would be billed for both resources.
 * Throws AppError(409) when a locked or manual log is in the way (see describeSplitLogBlockers).
 */
export async function moveLogsToSplitBlock(tx, { fromBlockId, toBlockId, fromDate, setSql, setParams }) {
    const [rows] = await tx.execute(
        `SELECT l.date, l.autoGenerated, ${lockedLogSql("l")} AS isLocked
         FROM \`daily_time_logs\` l
         WHERE l.assignmentBlockId = ? AND DATE(l.date) >= DATE(?)`,
        [fromBlockId, fromDate]
    );
    const blocker = describeSplitLogBlockers(rows);
    if (blocker) throw new AppError(blocker, 409);
    await tx.execute(
        `UPDATE \`daily_time_logs\`
         SET assignmentBlockId = ?, ${setSql}, updatedAt = NOW()
         WHERE assignmentBlockId = ? AND DATE(date) >= DATE(?)`,
        [toBlockId, ...setParams, fromBlockId, fromDate]
    );
}

/**
 * Throws AppError(400) when a block's full day (project value, else company value) plus its planned
 * overtime would exceed 24 hours - the auto generators would otherwise book an impossible day.
 */
export async function assertPlannedOvertimeFits(blocks, projectId, executor = dbTenant) {
    const run = (sql, params) => (typeof executor === "function" ? executor(sql, params) : executor.execute(sql, params));
    const [[company]] = await run("SELECT fullDayHours, overtimeStartsAfter FROM `company_settings` LIMIT 1", []);
    let proj = null;
    if (projectId) [[proj]] = await run("SELECT fullDayHours, overtimeStartsAfter FROM `projects` WHERE id = ? LIMIT 1", [projectId]);
    const { fullDayLimit } = resolveDayHourLimits({
        projectFullDayHours: proj?.fullDayHours,
        projectOvertimeStartsAfter: proj?.overtimeStartsAfter,
        globalFullDayHours: Number(company?.fullDayHours || 8),
        globalOvertimeStartsAfter: company?.overtimeStartsAfter,
    });
    const message = findPlannedOvertimeOverflow(blocks, fullDayLimit);
    if (message) throw new AppError(message, 400);
}
