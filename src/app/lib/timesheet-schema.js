import { getTenantPool } from "@/app/lib/db";

export async function ensureTimesheetColumns() {
    const pool = getTenantPool();

    const [rows] = await pool.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'timesheets'
           AND COLUMN_NAME IN ('includeVehicleDetailsInPdf', 'includeOperatorInPdf')`
    );
    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("includeVehicleDetailsInPdf")) {
        await pool.query("ALTER TABLE `timesheets` ADD COLUMN `includeVehicleDetailsInPdf` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!existingColumns.has("includeOperatorInPdf")) {
        await pool.query("ALTER TABLE `timesheets` ADD COLUMN `includeOperatorInPdf` TINYINT(1) NOT NULL DEFAULT 0");
    }
}
