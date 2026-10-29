-- ============================================================================
-- Schema changes - v3.14.0 (third-party vehicle owner payouts) + v3.15.0 (expense / maintenance VAT, categories, supplier)
-- Run it as a script:   mysql -u <user> -p <database> < db_scripts/2026-10-v3.15-owner-payouts-vat.sql
-- (plain statements only: no DELIMITER, no procedures; do NOT paste it into the interactive mysql prompt, long pastes get garbled)
--
-- ORDER (run top to bottom, once):
--   STEP 1  CREATE TABLE IF NOT EXISTS ...   re-runnable (does nothing if the table exists)
--   STEP 2  ALTER TABLE `vehicles` ...       NOT re-runnable: a second run fails with "Duplicate column name" /
--                                            "Duplicate key name" / "Duplicate foreign key". If it fails on the first
--                                            statement, the columns already exist (the app adds the six vehicle columns
--                                            by itself the first time a vehicle is saved) - then skip STEP 2 entirely.
--   STEP 3  INSERT IGNORE ...                re-runnable (permissions + grant to Super Admin / system roles)
--   STEP 4  ALTER TABLE `expense_types`, `expenses`, `maintenances` ...   NOT re-runnable (same errors as STEP 2); includes the
--                                            totalAmount = amount backfill for existing rows. If it fails on the first statement the
--                                            columns already exist (the app also adds them itself on first use) - then skip STEP 4.
--   Sections 2 and 4 are the only ones that cannot be run twice.
--
-- Nothing is dropped and no existing data is changed. The old free-text owner fields on vehicles are kept; use
-- Owners & Suppliers > "Import owners from vehicles" in the app to create owners from them and link the vehicles.
-- ============================================================================

-- STEP 1 - new tables --------------------------------------------------------

CREATE TABLE IF NOT EXISTS `suppliers` (
  `id` int NOT NULL AUTO_INCREMENT,
  `supplierCode` varchar(191) NOT NULL,
  `name` varchar(191) NOT NULL,
  `company` varchar(191) DEFAULT NULL,
  `trn` varchar(64) DEFAULT NULL,
  `contact` varchar(191) DEFAULT NULL,
  `email` varchar(191) DEFAULT NULL,
  `address` text,
  `bankName` varchar(191) DEFAULT NULL,
  `bankAccount` varchar(191) DEFAULT NULL,
  `iban` varchar(64) DEFAULT NULL,
  `paymentTermsDays` int NOT NULL DEFAULT '30',
  `isVehicleOwner` tinyint(1) NOT NULL DEFAULT '1',
  `status` enum('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `payoutMethod` enum('FIXED_RATE','PERCENT_OF_BILLED','FIXED_MONTHLY') DEFAULT NULL,
  `payoutRateType` enum('DAILY','HOURLY') DEFAULT NULL,
  `payoutRate` decimal(12,2) DEFAULT NULL,
  `payoutPercentage` decimal(6,2) DEFAULT NULL,
  `payoutMonthlyAmount` decimal(12,2) DEFAULT NULL,
  `notes` text,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `suppliers_supplierCode_key` (`supplierCode`),
  KEY `suppliers_tenant_status_idx` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS `third_party_settings` (
  `id` int NOT NULL AUTO_INCREMENT,
  `defaultMethod` enum('FIXED_RATE','PERCENT_OF_BILLED','FIXED_MONTHLY') NOT NULL DEFAULT 'FIXED_RATE',
  `defaultRateType` enum('DAILY','HOURLY') NOT NULL DEFAULT 'DAILY',
  `defaultRate` decimal(12,2) NOT NULL DEFAULT '0.00',
  `defaultPercentage` decimal(6,2) NOT NULL DEFAULT '0.00',
  `defaultMonthlyAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS `owner_statements` (
  `id` int NOT NULL AUTO_INCREMENT,
  `statementCode` varchar(191) NOT NULL,
  `supplierId` int NOT NULL,
  `periodStart` date NOT NULL,
  `periodEnd` date NOT NULL,
  `status` enum('DRAFT','APPROVED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  `totalAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `paidAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `notes` text,
  `approvedAt` datetime(3) DEFAULT NULL,
  `approvedBy` int DEFAULT NULL,
  `createdBy` int DEFAULT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `owner_statements_code_key` (`statementCode`),
  KEY `owner_statements_supplier_idx` (`supplierId`,`status`),
  CONSTRAINT `owner_statements_supplier_fkey` FOREIGN KEY (`supplierId`) REFERENCES `suppliers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS `owner_statement_lines` (
  `id` int NOT NULL AUTO_INCREMENT,
  `statementId` int NOT NULL,
  `vehicleId` int DEFAULT NULL,
  `vehicleLabel` varchar(191) DEFAULT NULL,
  `method` enum('FIXED_RATE','PERCENT_OF_BILLED','FIXED_MONTHLY') NOT NULL,
  `rateType` enum('DAILY','HOURLY') DEFAULT NULL,
  `rate` decimal(12,2) DEFAULT NULL,
  `percentage` decimal(6,2) DEFAULT NULL,
  `monthlyAmount` decimal(12,2) DEFAULT NULL,
  `termsSource` varchar(20) DEFAULT NULL,
  `days` int NOT NULL DEFAULT '0',
  `hours` double NOT NULL DEFAULT '0',
  `baseAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `amount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `note` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `owner_statement_lines_stmt_idx` (`statementId`),
  CONSTRAINT `owner_statement_lines_stmt_fkey` FOREIGN KEY (`statementId`) REFERENCES `owner_statements` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `owner_statement_lines_vehicle_fkey` FOREIGN KEY (`vehicleId`) REFERENCES `vehicles` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS `owner_payouts` (
  `id` int NOT NULL AUTO_INCREMENT,
  `payoutCode` varchar(191) NOT NULL,
  `supplierId` int NOT NULL,
  `payoutDate` date NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `paymentMode` enum('CASH','BANK_TRANSFER','CHEQUE','ONLINE') NOT NULL DEFAULT 'BANK_TRANSFER',
  `reference` varchar(191) DEFAULT NULL,
  `notes` text,
  `status` enum('POSTED','REVERSED') NOT NULL DEFAULT 'POSTED',
  `reversedAt` datetime(3) DEFAULT NULL,
  `reversalReason` varchar(255) DEFAULT NULL,
  `createdBy` int DEFAULT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `owner_payouts_code_key` (`payoutCode`),
  KEY `owner_payouts_supplier_idx` (`supplierId`,`status`),
  CONSTRAINT `owner_payouts_supplier_fkey` FOREIGN KEY (`supplierId`) REFERENCES `suppliers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS `owner_payout_allocations` (
  `id` int NOT NULL AUTO_INCREMENT,
  `payoutId` int NOT NULL,
  `statementId` int NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `owner_payout_alloc_payout_idx` (`payoutId`),
  KEY `owner_payout_alloc_stmt_idx` (`statementId`),
  CONSTRAINT `owner_payout_alloc_payout_fkey` FOREIGN KEY (`payoutId`) REFERENCES `owner_payouts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `owner_payout_alloc_stmt_fkey` FOREIGN KEY (`statementId`) REFERENCES `owner_statements` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- STEP 2 - vehicles: owner link + per-vehicle payout overrides (NOT re-runnable) ---

ALTER TABLE `vehicles` ADD COLUMN `supplierId` INT NULL DEFAULT NULL;
ALTER TABLE `vehicles` ADD COLUMN `payoutMethod` ENUM('FIXED_RATE','PERCENT_OF_BILLED','FIXED_MONTHLY') NULL DEFAULT NULL;
ALTER TABLE `vehicles` ADD COLUMN `payoutRateType` ENUM('DAILY','HOURLY') NULL DEFAULT NULL;
ALTER TABLE `vehicles` ADD COLUMN `payoutRate` DECIMAL(12,2) NULL DEFAULT NULL;
ALTER TABLE `vehicles` ADD COLUMN `payoutPercentage` DECIMAL(6,2) NULL DEFAULT NULL;
ALTER TABLE `vehicles` ADD COLUMN `payoutMonthlyAmount` DECIMAL(12,2) NULL DEFAULT NULL;
ALTER TABLE `vehicles` ADD KEY `vehicles_supplier_idx` (`supplierId`);
ALTER TABLE `vehicles` ADD CONSTRAINT `Vehicle_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `suppliers` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- STEP 3 - permissions for the two new modules (re-runnable) ---------------------

INSERT IGNORE INTO `permissions` (`module`, `action`) VALUES
  ('Suppliers', 'View'), ('Suppliers', 'Add'), ('Suppliers', 'Edit'), ('Suppliers', 'Delete'),
  ('Owner Payouts', 'View'), ('Owner Payouts', 'Add'), ('Owner Payouts', 'Edit'), ('Owner Payouts', 'Delete');

-- Grant them to the Super Admin / system roles (the app does the same on the next Users & Roles visit; other roles are untouched).
INSERT IGNORE INTO `role_permissions` (`roleId`, `permissionId`)
SELECT r.`id`, p.`id`
FROM `roles` r
JOIN `permissions` p ON p.`module` IN ('Suppliers', 'Owner Payouts')
WHERE r.`isSystem` = 1 OR r.`name` = 'Super Admin';

-- STEP 4 (v3.15.0) - expense categories, expense / maintenance VAT and supplier -----------------------------
-- NOT re-runnable (ALTER TABLE). Run once, after STEP 1 (the suppliers table must exist).
-- Categories: an expense type can have a parent (one level of sub-categories) and a "VAT applicable by default" flag.
-- Existing types stay top-level; expenses keep pointing at the same type, so nothing is migrated.
ALTER TABLE `expense_types` ADD COLUMN `parentId` INT NULL DEFAULT NULL;
ALTER TABLE `expense_types` ADD COLUMN `vatDefault` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `expense_types` ADD KEY `ExpenseType_parentId_idx` (`parentId`);
ALTER TABLE `expense_types` ADD CONSTRAINT `ExpenseType_parentId_fkey` FOREIGN KEY (`parentId`) REFERENCES `expense_types` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- `amount` stays the NET (ex-VAT) cost, so every existing report is unchanged; VAT and the gross total are stored beside it.
-- supplierName / supplierTrn are a snapshot (a later supplier edit cannot change a filed VAT return); supplierId links to
-- Owners & Suppliers (any supplier, not only vehicle owners).
ALTER TABLE `expenses` ADD COLUMN `supplierId` INT NULL DEFAULT NULL;
ALTER TABLE `expenses` ADD COLUMN `supplierName` VARCHAR(191) NULL DEFAULT NULL;
ALTER TABLE `expenses` ADD COLUMN `supplierTrn` VARCHAR(64) NULL DEFAULT NULL;
ALTER TABLE `expenses` ADD COLUMN `vatApplicable` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `expenses` ADD COLUMN `vatPercentage` DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE `expenses` ADD COLUMN `vatAmount` DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE `expenses` ADD COLUMN `totalAmount` DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE `expenses` ADD KEY `expenses_supplier_idx` (`supplierId`);
ALTER TABLE `expenses` ADD CONSTRAINT `Expense_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `suppliers` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
-- Existing expenses had no VAT: their gross total is their amount.
UPDATE `expenses` SET `totalAmount` = `amount` WHERE `totalAmount` = 0;

ALTER TABLE `maintenances` ADD COLUMN `supplierId` INT NULL DEFAULT NULL;
ALTER TABLE `maintenances` ADD COLUMN `supplierName` VARCHAR(191) NULL DEFAULT NULL;
ALTER TABLE `maintenances` ADD COLUMN `supplierTrn` VARCHAR(64) NULL DEFAULT NULL;
ALTER TABLE `maintenances` ADD COLUMN `vatApplicable` TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `maintenances` ADD COLUMN `vatPercentage` DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE `maintenances` ADD COLUMN `vatAmount` DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE `maintenances` ADD COLUMN `totalAmount` DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE `maintenances` ADD KEY `maintenances_supplier_idx` (`supplierId`);
ALTER TABLE `maintenances` ADD CONSTRAINT `Maintenance_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `suppliers` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
UPDATE `maintenances` SET `totalAmount` = COALESCE(`amount`, 0) WHERE `totalAmount` = 0;

-- Check STEP 4 (expect 7 + 7 + 2 rows):
-- SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
--   AND ((TABLE_NAME IN ('expenses','maintenances') AND COLUMN_NAME IN ('supplierId','supplierName','supplierTrn','vatApplicable','vatPercentage','vatAmount','totalAmount'))
--     OR (TABLE_NAME = 'expense_types' AND COLUMN_NAME IN ('parentId','vatDefault')));

-- Rollback for STEP 4 (manual, only if nothing uses it):
--   ALTER TABLE `maintenances` DROP FOREIGN KEY `Maintenance_supplierId_fkey`, DROP KEY `maintenances_supplier_idx`, DROP COLUMN `supplierId`, DROP COLUMN `supplierName`, DROP COLUMN `supplierTrn`, DROP COLUMN `vatApplicable`, DROP COLUMN `vatPercentage`, DROP COLUMN `vatAmount`, DROP COLUMN `totalAmount`;
--   ALTER TABLE `expenses` DROP FOREIGN KEY `Expense_supplierId_fkey`, DROP KEY `expenses_supplier_idx`, DROP COLUMN `supplierId`, DROP COLUMN `supplierName`, DROP COLUMN `supplierTrn`, DROP COLUMN `vatApplicable`, DROP COLUMN `vatPercentage`, DROP COLUMN `vatAmount`, DROP COLUMN `totalAmount`;
--   ALTER TABLE `expense_types` DROP FOREIGN KEY `ExpenseType_parentId_fkey`, DROP KEY `ExpenseType_parentId_idx`, DROP COLUMN `parentId`, DROP COLUMN `vatDefault`;
