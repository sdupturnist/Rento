import { getTenantPool } from "@/app/lib/db";

export async function ensureDailyTimeLogColumns() {
    const pool = getTenantPool();

    const [rows] = await pool.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'daily_time_logs'
           AND COLUMN_NAME IN ('operatorRateSnapshot', 'isTimedShift', 'shiftStartAt',
                                'operatorRegularHours', 'operatorOvertimeHours', 'operatorHolidayHours', 'operatorIsHoliday', 'labourMode', 'rentTypeSnapshot')`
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
    // Populated only on VEHICLE blocks that carry a riding operator (withOperator) — the
    // vehicle's own regularHours/overtimeHours/holidayHours stay flat (a vehicle has no
    // overtime), so the operator's real OT/holiday split needs its own columns. NULL for
    // every other blockType, where regularHours/overtimeHours/holidayHours already ARE the
    // operator's split.
    if (!existingColumns.has("operatorRegularHours")) {
        await pool.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorRegularHours` DECIMAL(6,2) NULL");
    }
    if (!existingColumns.has("operatorOvertimeHours")) {
        await pool.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorOvertimeHours` DECIMAL(6,2) NULL");
    }
    if (!existingColumns.has("operatorHolidayHours")) {
        await pool.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorHolidayHours` DECIMAL(6,2) NULL");
    }
    if (!existingColumns.has("operatorIsHoliday")) {
        await pool.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorIsHoliday` TINYINT(1) NULL");
    }
    // Snapshot of the labour row's mode (QUANTITY/PERSON) at generation time — calculations
    // branch on this, never on the live global setting.
    if (!existingColumns.has("labourMode")) {
        await pool.query("ALTER TABLE `daily_time_logs` ADD COLUMN `labourMode` VARCHAR(10) NULL");
    }
    // Unit (HOURLY/DAILY/MONTHLY) that rateSnapshot is expressed in — set whenever a VEHICLE
    // row snapshots the vehicle's baseRentAmount. NULL on older rows (readers fall back to the
    // vehicle's current baseRentType; scripts/apply-rent-type-snapshot.js backfills them).
    if (!existingColumns.has("rentTypeSnapshot")) {
        await pool.query("ALTER TABLE `daily_time_logs` ADD COLUMN `rentTypeSnapshot` VARCHAR(10) NULL");
    }
}
