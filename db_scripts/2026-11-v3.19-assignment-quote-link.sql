-- ============================================================================
-- Schema change - v3.19.0 (optional link from an assignment to its quotation)
-- Optional: the app adds this column itself the first time an assignment or quote screen is used.
--     mysql -u <user> -p <database> < db_scripts/2026-11-v3.19-assignment-quote-link.sql
-- NOT re-runnable: a second run fails with "Duplicate column name 'quoteId'" (skip it if the app already added it).
-- Needs the `quotes` table (the Quotes module creates it on first use).
-- ============================================================================

ALTER TABLE `assignments` ADD COLUMN `quoteId` INT NULL DEFAULT NULL;
ALTER TABLE `assignments` ADD KEY `assignments_quoteId_idx` (`quoteId`);
-- Deleting a quote unlinks its assignments (does not block the delete).
ALTER TABLE `assignments` ADD CONSTRAINT `assignments_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `quotes` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Check (expect 1 row)
SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignments' AND COLUMN_NAME = 'quoteId';

-- Rollback (manual):
-- ALTER TABLE `assignments` DROP FOREIGN KEY `assignments_quoteId_fkey`;
-- ALTER TABLE `assignments` DROP KEY `assignments_quoteId_idx`;
-- ALTER TABLE `assignments` DROP COLUMN `quoteId`;
