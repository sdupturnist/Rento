import { getTenantPool } from "@/app/lib/db";

/**
 * Lazily ensures `timesheet_lines.assignmentBlockId` exists. This lets
 * downstream consumers (timesheet-pdf.js's DETAILED view) tell apart two
 * timed-shift lines for the same resource+date, which aggregateLogsIntoLines
 * already keys separately — without it, the PDF's vehicle/operator pairing
 * key (date+vehicleId alone) would collide and silently drop one shift's row.
 * scripts/add_shift_support_columns.js is the one-shot production migration
 * for the same column.
 */
export async function ensureTimesheetLineColumns() {
    const pool = getTenantPool();

    const [rows] = await pool.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'timesheet_lines'
           AND COLUMN_NAME IN ('assignmentBlockId')`
    );
    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("assignmentBlockId")) {
        await pool.query("ALTER TABLE `timesheet_lines` ADD COLUMN `assignmentBlockId` INT NULL");
    }
}
