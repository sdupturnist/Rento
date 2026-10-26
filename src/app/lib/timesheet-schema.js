import { getTenantPool } from "@/app/lib/db";

export async function ensureTimesheetColumns() {
    const pool = getTenantPool();

    const [rows] = await pool.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'timesheets'
           AND COLUMN_NAME IN ('includeVehicleDetailsInPdf', 'includeOperatorInPdf', 'includeShiftTimeInPdf', 'includeBilledHoursInPdf', 'isSignedTimesheet', 'signatureDate', 'attachmentPath', 'attachmentName', 'labourOtEnabled', 'fullDayHoursSnapshot', 'monthlyRateBasisSnapshot')`
    );
    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("includeVehicleDetailsInPdf")) {
        await pool.query("ALTER TABLE `timesheets` ADD COLUMN `includeVehicleDetailsInPdf` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!existingColumns.has("includeOperatorInPdf")) {
        await pool.query("ALTER TABLE `timesheets` ADD COLUMN `includeOperatorInPdf` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!existingColumns.has("includeShiftTimeInPdf")) {
        await pool.query("ALTER TABLE `timesheets` ADD COLUMN `includeShiftTimeInPdf` TINYINT(1) NOT NULL DEFAULT 1");
    }
    if (!existingColumns.has("includeBilledHoursInPdf")) {
        await pool.query("ALTER TABLE `timesheets` ADD COLUMN `includeBilledHoursInPdf` TINYINT(1) NOT NULL DEFAULT 0");
    }
    // Snapshot of the labour OT switch at generation — person-mode labour lines are priced
    // from this, so later settings changes never reprice an existing timesheet.
    if (!existingColumns.has("labourOtEnabled")) {
        await pool.query("ALTER TABLE `timesheets` ADD COLUMN `labourOtEnabled` TINYINT(1) NULL");
    }
    if (!existingColumns.has("isSignedTimesheet")) {
        await pool.query("ALTER TABLE `timesheets` ADD COLUMN `isSignedTimesheet` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!existingColumns.has("signatureDate")) {
        await pool.query("ALTER TABLE `timesheets` ADD COLUMN `signatureDate` DATETIME NULL");
    }
    if (!existingColumns.has("attachmentPath")) {
        await pool.query("ALTER TABLE `timesheets` ADD COLUMN `attachmentPath` VARCHAR(500) NULL");
    }
    if (!existingColumns.has("attachmentName")) {
        await pool.query("ALTER TABLE `timesheets` ADD COLUMN `attachmentName` VARCHAR(255) NULL");
    }
    // Billing basis frozen at generation (like labourOtEnabled): invoices and reports price from
    // these, never from the live company/project settings. NULL on legacy timesheets.
    if (!existingColumns.has("fullDayHoursSnapshot")) {
        await pool.query("ALTER TABLE `timesheets` ADD COLUMN `fullDayHoursSnapshot` DOUBLE NULL");
    }
    if (!existingColumns.has("monthlyRateBasisSnapshot")) {
        await pool.query("ALTER TABLE `timesheets` ADD COLUMN `monthlyRateBasisSnapshot` VARCHAR(20) NULL");
    }
}
