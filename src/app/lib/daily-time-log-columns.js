import { getTenantPool } from "@/app/lib/db";

export async function ensureDailyTimeLogColumns() {
    const pool = getTenantPool();

    const [rows] = await pool.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'daily_time_logs'
           AND COLUMN_NAME IN ('operatorRateSnapshot', 'isTimedShift', 'shiftStartAt')`
    );
    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("operatorRateSnapshot")) {
        await pool.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorRateSnapshot` DECIMAL(10,2) NULL");
    }
    if (!existingColumns.has("isTimedShift")) {
        await pool.query("ALTER TABLE `daily_time_logs` ADD COLUMN `isTimedShift` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!existingColumns.has("shiftStartAt")) {
        await pool.query("ALTER TABLE `daily_time_logs` ADD COLUMN `shiftStartAt` DATETIME(3) NULL");
    }
}
