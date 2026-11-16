-- ============================================================================
-- Schema change - v3.18.0 (multiple timesheet attachments per invoice)
-- Optional: the app creates this table itself the first time an invoice is opened or saved.
--     mysql -u <user> -p <database> < db_scripts/2026-11-v3.18-invoice-attachments.sql
-- Re-runnable (CREATE TABLE IF NOT EXISTS). No data is moved: an existing invoice's single
-- attachment (invoices.attachmentPath) is shown as-is and copied into this table on its next save.
-- The invoices.attachmentPath / attachmentName / isSignedTimesheet / signatureDate columns stay and
-- mirror this table after each save (first file / any file signed / latest signature date).
-- ============================================================================

CREATE TABLE IF NOT EXISTS `invoice_attachments` (
    `id` INT NOT NULL AUTO_INCREMENT,
    `invoiceId` INT NOT NULL,
    `filePath` VARCHAR(500) NOT NULL,
    `fileName` VARCHAR(255) NULL,
    `isSignedTimesheet` TINYINT(1) NOT NULL DEFAULT 0,
    `signatureDate` DATETIME NULL DEFAULT NULL,
    `sortOrder` INT NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`id`),
    KEY `invoice_attachments_invoiceId_idx` (`invoiceId`),
    CONSTRAINT `invoice_attachments_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `invoices` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Check (expect 1 row)
SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_attachments';

-- Rollback (manual): DROP TABLE `invoice_attachments`;
