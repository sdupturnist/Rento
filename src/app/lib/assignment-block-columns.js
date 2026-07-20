import { getTenantPool } from "@/app/lib/db";

/**
 * Lazily ensures the timed-shift columns exist on `assignment_blocks`.
 * Mirrors the guarded-ALTER pattern used by ensureDailyTimeLogColumns()
 * (daily-time-log-columns.js) so dev/staging DBs stay in sync without a
 * manual migration step; scripts/add_shift_support_columns.js is the
 * one-shot production migration for the same columns.
 */
export async function ensureAssignmentBlockShiftColumns() {
    const pool = getTenantPool();

    const [rows] = await pool.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'assignment_blocks'
           AND COLUMN_NAME IN ('isTimedShift', 'shiftStartTime', 'shiftDurationHours')`
    );
    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("isTimedShift")) {
        await pool.query("ALTER TABLE `assignment_blocks` ADD COLUMN `isTimedShift` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!existingColumns.has("shiftStartTime")) {
        await pool.query("ALTER TABLE `assignment_blocks` ADD COLUMN `shiftStartTime` TIME NULL");
    }
    if (!existingColumns.has("shiftDurationHours")) {
        await pool.query("ALTER TABLE `assignment_blocks` ADD COLUMN `shiftDurationHours` DECIMAL(4,2) NULL");
    }
}
