-- ============================================================================
-- Schema change - v3.17.0 (owner management on/off switch)
-- Run as a script, once, AFTER db_scripts/2026-10-v3.15-owner-payouts-vat.sql (it needs the third_party_settings table):
--     mysql -u <user> -p <database> < db_scripts/2026-10-v3.17-owner-module-switch.sql
-- Plain statements only (no DELIMITER, no procedures). NOT re-runnable: a second run fails with "Duplicate column name 'ownersEnabled'".
-- (The app also adds this column by itself the first time the setting is read, so if the app already did, skip this file.)
-- ============================================================================

-- Settings > Third-Party Owners > "Enable owner management and payouts". OFF (0) by default = HIGHWAY behaves as before:
-- plain owner text fields on a third-party vehicle, no Owners & Suppliers / Owner Payouts menus.
ALTER TABLE `third_party_settings` ADD COLUMN `ownersEnabled` TINYINT(1) NOT NULL DEFAULT 0;

-- Optional: if you ALREADY use owners and payouts and want them to stay on, switch it on now (otherwise turn it on in Settings).
-- UPDATE `third_party_settings` SET `ownersEnabled` = 1;

-- Check (expect 1 row)
SELECT COLUMN_NAME, COLUMN_TYPE, COLUMN_DEFAULT FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'third_party_settings' AND COLUMN_NAME = 'ownersEnabled';

-- Rollback (manual): ALTER TABLE `third_party_settings` DROP COLUMN `ownersEnabled`;
