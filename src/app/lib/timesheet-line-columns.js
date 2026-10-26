import { getTenantPool } from "@/app/lib/db";

/**
 * Lazily ensures `timesheet_lines.assignmentBlockId`/`billedHours` exist.
 * `assignmentBlockId` lets downstream consumers (timesheet-pdf.js's DETAILED
 * view) tell apart two timed-shift lines for the same resource+date, which
 * aggregateLogsIntoLines already keys separately — without it, the PDF's
 * vehicle/operator pairing key (date+vehicleId alone) would collide and
 * silently drop one shift's row.
 * `billedHours` is a VEHICLE-only, additive figure: the day-rate-floored
 * hours a Daily-cycle vehicle line was actually charged for, alongside
 * regularHours/overtimeHours/holidayHours/totalHours which stay the real
 * worked hours. NULL for every other blockType (their billed and actual
 * hours never diverge).
 */
export async function ensureTimesheetLineColumns() {
    const pool = getTenantPool();

    const [rows] = await pool.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'timesheet_lines'
           AND COLUMN_NAME IN ('assignmentBlockId', 'billedHours', 'labourMode', 'rentTypeSnapshot', 'bundleBillingSnapshot', 'bundlePriceSnapshot')`
    );
    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("assignmentBlockId")) {
        await pool.query("ALTER TABLE `timesheet_lines` ADD COLUMN `assignmentBlockId` INT NULL");
    }
    if (!existingColumns.has("billedHours")) {
        await pool.query("ALTER TABLE `timesheet_lines` ADD COLUMN `billedHours` DOUBLE NULL DEFAULT NULL");
    }
    // Snapshot of the labour row's mode (QUANTITY/PERSON); NULL for non-labour lines.
    if (!existingColumns.has("labourMode")) {
        await pool.query("ALTER TABLE `timesheet_lines` ADD COLUMN `labourMode` VARCHAR(10) NULL");
    }
    // Unit (HOURLY/DAILY/MONTHLY) that a VEHICLE line's rateSnapshot is expressed in, carried
    // over from the daily_time_logs row so invoices don't re-read the vehicle's current type.
    if (!existingColumns.has("rentTypeSnapshot")) {
        await pool.query("ALTER TABLE `timesheet_lines` ADD COLUMN `rentTypeSnapshot` VARCHAR(10) NULL");
    }
    // Bundle Package pricing frozen at generation; invoices read these, not the live block/template.
    if (!existingColumns.has("bundleBillingSnapshot")) {
        await pool.query("ALTER TABLE `timesheet_lines` ADD COLUMN `bundleBillingSnapshot` TINYINT(1) NULL");
    }
    if (!existingColumns.has("bundlePriceSnapshot")) {
        await pool.query("ALTER TABLE `timesheet_lines` ADD COLUMN `bundlePriceSnapshot` DECIMAL(12,4) NULL");
    }
}
