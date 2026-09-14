import { getTenantPool } from "@/app/lib/db";

export async function ensureTimesheetSettingsColumns() {
    const pool = getTenantPool();

    const [rows] = await pool.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'timesheet_settings'
           AND COLUMN_NAME IN ('hideCompletedAssignments', 'defaultIncludeVehicleDetailsInPdf', 'defaultIncludeOperatorInPdf', 'defaultIncludeShiftTimeInPdf', 'defaultIncludeBilledHoursInPdf')`
    );
    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("hideCompletedAssignments")) {
        await pool.query("ALTER TABLE `timesheet_settings` ADD COLUMN `hideCompletedAssignments` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!existingColumns.has("defaultIncludeVehicleDetailsInPdf")) {
        await pool.query("ALTER TABLE `timesheet_settings` ADD COLUMN `defaultIncludeVehicleDetailsInPdf` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!existingColumns.has("defaultIncludeOperatorInPdf")) {
        await pool.query("ALTER TABLE `timesheet_settings` ADD COLUMN `defaultIncludeOperatorInPdf` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!existingColumns.has("defaultIncludeShiftTimeInPdf")) {
        await pool.query("ALTER TABLE `timesheet_settings` ADD COLUMN `defaultIncludeShiftTimeInPdf` TINYINT(1) NOT NULL DEFAULT 1");
    }
    if (!existingColumns.has("defaultIncludeBilledHoursInPdf")) {
        await pool.query("ALTER TABLE `timesheet_settings` ADD COLUMN `defaultIncludeBilledHoursInPdf` TINYINT(1) NOT NULL DEFAULT 0");
    }
}
