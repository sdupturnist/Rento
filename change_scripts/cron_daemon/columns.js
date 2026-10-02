const { db } = require("./db");

/**
 * CommonJS mirror of src/app/lib/daily-time-log-columns.js's ensureDailyTimeLogColumns().
 * The Next.js app is normally the only thing that runs this lazy migration — but this
 * standalone daemon writes the same columns (operatorRegularHours/operatorOvertimeHours/
 * operatorHolidayHours/operatorIsHoliday, isTimedShift/shiftStartAt/operatorRateSnapshot)
 * on every generation run, and had no guard of its own: against a tenant DB whose app side
 * hadn't yet triggered the migration, the INSERT would throw "Unknown column" and silently
 * drop that day's auto-generated time logs with nobody watching. Idempotent — checks
 * INFORMATION_SCHEMA first, same as the app-side helper.
 */
async function ensureDailyTimeLogColumns() {
    // pool.query (not the prepared-statement .execute the default `db` export uses) — matches
    // how the app-side helper runs these same ALTERs, and avoids any prepared-DDL quirks.
    const [rows] = await db.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'daily_time_logs'
           AND COLUMN_NAME IN ('operatorRateSnapshot', 'isTimedShift', 'shiftStartAt',
                                'operatorRegularHours', 'operatorOvertimeHours', 'operatorHolidayHours', 'operatorIsHoliday', 'labourMode', 'rentTypeSnapshot')`
    );
    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("operatorRateSnapshot")) {
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorRateSnapshot` DECIMAL(10,2) NULL");
    }
    if (!existingColumns.has("isTimedShift")) {
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `isTimedShift` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!existingColumns.has("shiftStartAt")) {
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `shiftStartAt` DATETIME(3) NULL");
    }
    if (!existingColumns.has("operatorRegularHours")) {
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorRegularHours` DECIMAL(6,2) NULL");
    }
    if (!existingColumns.has("operatorOvertimeHours")) {
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorOvertimeHours` DECIMAL(6,2) NULL");
    }
    if (!existingColumns.has("operatorHolidayHours")) {
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorHolidayHours` DECIMAL(6,2) NULL");
    }
    if (!existingColumns.has("operatorIsHoliday")) {
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorIsHoliday` TINYINT(1) NULL");
    }
    if (!existingColumns.has("labourMode")) {
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `labourMode` VARCHAR(10) NULL");
    }
    if (!existingColumns.has("rentTypeSnapshot")) {
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `rentTypeSnapshot` VARCHAR(10) NULL");
    }
}

module.exports = { ensureDailyTimeLogColumns };
