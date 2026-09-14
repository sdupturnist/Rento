-- =============================================================================
-- sql_changes.sql — Schema migration for the 14 Sept 2026 session
-- =============================================================================
-- Run this ONCE against production before (or immediately as part of) deploying
-- the corresponding code changes, and BEFORE restarting/redeploying the RENT_CRON
-- daemon. See newchanges14sept.md for full context on every change.
--
-- Why run this manually instead of relying on the app's own lazy migration:
--   1. RENT_CRON is a separately-deployed process with its own DB connection and
--      does NOT run any migration itself — it assumes these columns already
--      exist. If it runs before the main app has ever triggered its lazy
--      migration, its INSERT into the new operator*Hours columns will fail.
--   2. If you run the main app in PM2 cluster mode (multiple instances), two
--      instances could race to ALTER the same table at the same moment right
--      after deploy — this script removes that race entirely.
--
-- Safety: plain MySQL does NOT support `ADD COLUMN IF NOT EXISTS` (that's a
-- MariaDB-only extension) — each column below is instead added via a small
-- dynamic-SQL guard that checks INFORMATION_SCHEMA.COLUMNS first, so this
-- script is genuinely safe to run more than once and works on stock MySQL
-- 5.7+ / 8.x / 9.x. Tested against MySQL 9.6.0 Community Server.
--
-- This script only adds columns (schema only). It does NOT backfill historical
-- data into the new operator*Hours columns on daily_time_logs — that is a
-- separate, optional step handled by `scripts/backfill-operator-hours.js`
-- (a Node script, not plain SQL, since it needs to replicate the app's
-- per-project settings-override logic to compute correct historical values).
-- Run that separately, after this script, only if you want historical rows
-- corrected too — new rows are populated correctly by the app code regardless.
-- =============================================================================

DELIMITER $$

DROP PROCEDURE IF EXISTS `_add_column_if_not_exists`$$
CREATE PROCEDURE `_add_column_if_not_exists`(
    IN p_table  VARCHAR(64),
    IN p_column VARCHAR(64),
    IN p_def    VARCHAR(255)
)
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND COLUMN_NAME = p_column
    ) THEN
        SET @ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_def);
        PREPARE stmt FROM @ddl;
        EXECUTE stmt;
        DEALLOCATE PREPARE stmt;
    END IF;
END$$

DELIMITER ;

-- -----------------------------------------------------------------------------
-- 1. daily_time_logs — operator-hours split for VEHICLE-with-operator rows
--    (root-cause fix: a vehicle's own billing stays flat; a riding operator's
--    real OT/holiday split now has somewhere to be stored)
-- -----------------------------------------------------------------------------
CALL _add_column_if_not_exists('daily_time_logs', 'operatorRegularHours',  'DECIMAL(6,2) NULL');
CALL _add_column_if_not_exists('daily_time_logs', 'operatorOvertimeHours', 'DECIMAL(6,2) NULL');
CALL _add_column_if_not_exists('daily_time_logs', 'operatorHolidayHours',  'DECIMAL(6,2) NULL');
CALL _add_column_if_not_exists('daily_time_logs', 'operatorIsHoliday',     'TINYINT(1) NULL');

-- -----------------------------------------------------------------------------
-- 2. timesheet_lines — Actual vs Billed hours (Daily-cycle short-day floor)
-- -----------------------------------------------------------------------------
CALL _add_column_if_not_exists('timesheet_lines', 'billedHours', 'DOUBLE NULL DEFAULT NULL');

-- -----------------------------------------------------------------------------
-- 3. invoice_items — same billed/actual distinction, persisted for edit-mode
-- -----------------------------------------------------------------------------
CALL _add_column_if_not_exists('invoice_items', 'billedHours', 'DOUBLE NULL DEFAULT NULL');

-- -----------------------------------------------------------------------------
-- 4. timesheets — per-timesheet "Include Billed Hours in PDF" checkbox
--    (mirrors the existing includeVehicleDetailsInPdf / includeOperatorInPdf /
--    includeShiftTimeInPdf columns on this same table)
-- -----------------------------------------------------------------------------
CALL _add_column_if_not_exists('timesheets', 'includeBilledHoursInPdf', 'TINYINT(1) NOT NULL DEFAULT 0');

-- -----------------------------------------------------------------------------
-- 5. timesheet_settings — global default for the checkbox above
--    (mirrors the existing defaultIncludeVehicleDetailsInPdf / etc. columns)
-- -----------------------------------------------------------------------------
CALL _add_column_if_not_exists('timesheet_settings', 'defaultIncludeBilledHoursInPdf', 'TINYINT(1) NOT NULL DEFAULT 0');

-- Clean up the helper procedure — it's a one-time migration tool, not app schema.
DROP PROCEDURE IF EXISTS `_add_column_if_not_exists`;

-- =============================================================================
-- Verification — run after the above to confirm all 6 columns landed
-- =============================================================================
SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND (
        (TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME IN ('operatorRegularHours', 'operatorOvertimeHours', 'operatorHolidayHours', 'operatorIsHoliday'))
     OR (TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'billedHours')
     OR (TABLE_NAME = 'invoice_items' AND COLUMN_NAME = 'billedHours')
     OR (TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'includeBilledHoursInPdf')
     OR (TABLE_NAME = 'timesheet_settings' AND COLUMN_NAME = 'defaultIncludeBilledHoursInPdf')
      )
ORDER BY TABLE_NAME, COLUMN_NAME;
-- Expect exactly 8 rows back.
