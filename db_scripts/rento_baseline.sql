-- ---------------------------------------------------------------------------------------------
-- RentO standalone baseline schema (fresh install AND safe upgrade of an older database).
--
--   * Idempotent: every table is CREATE TABLE IF NOT EXISTS; no table is ever dropped, so running it
--     against a database that already holds data never destroys anything.
--   * Section 1 creates every table the app uses (incl. labour, material, detour-service, quote,
--     invoice_timesheets, timesheet_assignments, storage_usage_stats, labour person-mode tables).
--   * Section 2 upgrades tables that already existed from an OLDER baseline: it adds every column
--     introduced since then (guarded by INFORMATION_SCHEMA checks, safe to re-run). It mirrors
--     scripts/apply-labour-person-mode.js, apply-quote-tables.js, apply-invoice-days-column.js,
--     add_project_overrides_columns.js, add_maintenance_reminder_columns.js, add_user_isSystem_flag.js,
--     alter_avatar_column.js, create-timesheet-assignments-table.js, apply-storage-usage-table.js and the
--     request-time ensure*() helpers in src/app/lib. Those scripts remain valid and can still be run.
--   * Contains schema only (no data). Roles/permissions are seeded by the app on first login;
--     lookup lists can be seeded with scripts/seed-master-configs.js.
--
-- Usage:  mysql -u <user> -p <database> < scripts/rento_baseline.sql
-- Regenerated 2026-10-02 from rento_highway_standalone.sql + all scripts/apply-*.js migrations
-- (applied to a scratch MySQL 9.6 and dumped with SHOW CREATE TABLE).
-- ---------------------------------------------------------------------------------------------

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;
SET @OLD_SQL_MODE = @@SQL_MODE, SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';

-- ============================== Section 1: tables ==============================

CREATE TABLE IF NOT EXISTS `activity_logs` (
  `id` int NOT NULL AUTO_INCREMENT,
  `entityType` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `entityId` int NOT NULL,
  `action` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `description` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `userId` int DEFAULT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `ActivityLog_entityType_entityId_idx` (`entityType`,`entityId`),
  KEY `ActivityLog_userId_fkey` (`userId`),
  CONSTRAINT `ActivityLog_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `api_keys` (
  `id` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `key` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `isActive` tinyint(1) NOT NULL DEFAULT '1',
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `lastUsed` datetime(3) DEFAULT NULL,
  `createdByUserId` int DEFAULT NULL,
  `keyPrefix` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `scopes` json DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `api_keys_key_key` (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `assignment_attachments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `assignmentId` int NOT NULL,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `url` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `remarks` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `AssignmentAttachment_assignmentId_fkey` (`assignmentId`),
  CONSTRAINT `AssignmentAttachment_assignmentId_fkey` FOREIGN KEY (`assignmentId`) REFERENCES `assignments` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `assignment_block_attachments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `assignmentBlockId` int NOT NULL,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `url` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `remarks` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `AssignmentBlockAttachment_assignmentBlockId_fkey` (`assignmentBlockId`),
  CONSTRAINT `AssignmentBlockAttachment_assignmentBlockId_fkey` FOREIGN KEY (`assignmentBlockId`) REFERENCES `assignment_blocks` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `assignment_blocks` (
  `id` int NOT NULL AUTO_INCREMENT,
  `blockType` enum('VEHICLE','OPERATOR','MATERIAL','LABOUR','DETOUR') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'VEHICLE',
  `assignmentId` int NOT NULL,
  `vehicleId` int DEFAULT NULL,
  `operatorId` int DEFAULT NULL,
  `materialId` int DEFAULT NULL,
  `labourTypeId` int DEFAULT NULL,
  `quantity` double DEFAULT NULL,
  `detourTemplateId` int DEFAULT NULL,
  `defaultHours` double DEFAULT NULL,
  `bundleBilling` tinyint(1) NOT NULL DEFAULT '0',
  `detourBlockId` int DEFAULT NULL,
  `withOperator` tinyint(1) NOT NULL DEFAULT '0',
  `workType` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `isBillable` tinyint(1) NOT NULL DEFAULT '1',
  `startDate` datetime(3) NOT NULL,
  `endDate` datetime(3) NOT NULL,
  `billingCycle` enum('DAILY','HOURLY','MONTHLY') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `enableAutoTimeLogs` tinyint(1) NOT NULL DEFAULT '1',
  `plannedOvertimeHours` double NOT NULL DEFAULT '0',
  `includeWeekendsForAutoLogs` tinyint(1) DEFAULT NULL,
  `endedAt` datetime(3) DEFAULT NULL,
  `status` enum('ACTIVE','COMPLETED','STOPPED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ACTIVE',
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `bundlePrice` decimal(10,2) DEFAULT NULL,
  `isTimedShift` tinyint(1) NOT NULL DEFAULT '0',
  `shiftStartTime` time DEFAULT NULL,
  `shiftDurationHours` decimal(4,2) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `AssignmentBlock_vehicleId_startDate_endDate_idx` (`vehicleId`,`startDate`,`endDate`),
  KEY `AssignmentBlock_operatorId_startDate_endDate_idx` (`operatorId`,`startDate`,`endDate`),
  KEY `AssignmentBlock_assignmentId_fkey` (`assignmentId`),
  KEY `ab_materialId_idx` (`materialId`),
  KEY `ab_labourTypeId_idx` (`labourTypeId`),
  KEY `ab_detourBlockId_idx` (`detourBlockId`),
  KEY `ab_detourTemplateId_idx` (`detourTemplateId`),
  CONSTRAINT `ab_detourBlockId_fk` FOREIGN KEY (`detourBlockId`) REFERENCES `assignment_blocks` (`id`) ON DELETE CASCADE,
  CONSTRAINT `ab_detourTemplateId_fk` FOREIGN KEY (`detourTemplateId`) REFERENCES `detour_service_templates` (`id`) ON DELETE SET NULL,
  CONSTRAINT `ab_labourTypeId_fk` FOREIGN KEY (`labourTypeId`) REFERENCES `labours` (`id`) ON DELETE SET NULL,
  CONSTRAINT `ab_materialId_fk` FOREIGN KEY (`materialId`) REFERENCES `materials` (`id`) ON DELETE SET NULL,
  CONSTRAINT `AssignmentBlock_assignmentId_fkey` FOREIGN KEY (`assignmentId`) REFERENCES `assignments` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `AssignmentBlock_operatorId_fkey` FOREIGN KEY (`operatorId`) REFERENCES `operators` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `AssignmentBlock_vehicleId_fkey` FOREIGN KEY (`vehicleId`) REFERENCES `vehicles` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `assignment_settings` (
  `id` int NOT NULL AUTO_INCREMENT,
  `defaultBillingCycle` enum('DAILY','HOURLY','MONTHLY') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DAILY',
  `allowAssignmentBillingOverride` tinyint(1) NOT NULL DEFAULT '1',
  `enforceStrictAvailabilityLock` tinyint(1) NOT NULL DEFAULT '1',
  `updatedAt` datetime(3) NOT NULL,
  `codePadding` int NOT NULL DEFAULT '4',
  `codePrefix` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ASG',
  `codeStartingNumber` int NOT NULL DEFAULT '1001',
  `defaultEnableAutoTimeLogs` tinyint(1) NOT NULL DEFAULT '1',
  `includeWeekendsForAutoLogs` tinyint(1) NOT NULL DEFAULT '0',
  `defaultWithOperator` tinyint(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `assignments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `startDate` datetime(3) NOT NULL,
  `endDate` datetime(3) NOT NULL,
  `status` enum('DRAFT','ACTIVE','COMPLETED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ACTIVE',
  `billingCycle` enum('DAILY','HOURLY','MONTHLY') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DAILY',
  `customerId` int DEFAULT NULL,
  `projectId` int DEFAULT NULL,
  `quoteId` int DEFAULT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  `assignmentCode` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `enableAutoTimeLogs` tinyint(1) NOT NULL DEFAULT '1',
  `isInternal` tinyint(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `Assignment_assignmentCode_key` (`assignmentCode`),
  KEY `Assignment_customerId_fkey` (`customerId`),
  KEY `Assignment_projectId_fkey` (`projectId`),
  KEY `assignments_quoteId_idx` (`quoteId`),
  KEY `assignments_dates_idx` (`startDate`,`endDate`),
  CONSTRAINT `Assignment_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `Assignment_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `projects` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `assignments_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `quotes` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `branding_settings` (
  `id` int NOT NULL AUTO_INCREMENT,
  `appName` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `slogan` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `loginBrandName` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `logoUrl` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `faviconUrl` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `updatedAt` datetime(3) NOT NULL,
  `primaryColor` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `metaDescription` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `metaTitle` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `company_settings` (
  `id` int NOT NULL AUTO_INCREMENT,
  `companyName` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'My Company',
  `address` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `city` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `state` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `country` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `zipCode` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `phone` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `taxNumber` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `logoUrl` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `website` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `currency` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'USD',
  `dateFormat` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DD/MM/YYYY',
  `timeZone` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'UTC',
  `currencySymbol` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '$',
  `currencyPosition` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'BEFORE',
  `updatedAt` datetime(3) NOT NULL,
  `fullDayHours` double NOT NULL DEFAULT '8',
  `holidayMultiplier` double NOT NULL DEFAULT '2',
  `overtimeMultiplier` double NOT NULL DEFAULT '1.5',
  `overtimeStartsAfter` double NOT NULL DEFAULT '8',
  `weekendMultiplier` double NOT NULL DEFAULT '1.5',
  `weekendTreatedAs` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'OVERTIME',
  `workTypeLabels` json DEFAULT NULL,
  `enableVat` tinyint(1) NOT NULL DEFAULT '0',
  `vatPercentage` double NOT NULL DEFAULT '5',
  `weekStartsOn` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'Monday',
  `weekendDays` json DEFAULT NULL,
  `companyEmail` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `pdfLogoUrl` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `pdfThemeColor` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `onboardingCompleted` tinyint(1) NOT NULL DEFAULT '0',
  `onboardingCompletedAt` datetime(3) DEFAULT NULL,
  `phoneCountryCode` varchar(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '+971',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `contact_persons` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `designation` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `email` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `phone` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `phoneCountryCode` varchar(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT '+971',
  `isPrimary` tinyint(1) NOT NULL DEFAULT '0',
  `customerId` int NOT NULL,
  PRIMARY KEY (`id`),
  KEY `ContactPerson_customerId_fkey` (`customerId`),
  CONSTRAINT `ContactPerson_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cron_settings` (
  `id` int NOT NULL DEFAULT '1',
  `is_enabled` tinyint(1) NOT NULL DEFAULT '1',
  `timezone` varchar(100) NOT NULL DEFAULT 'UTC',
  `frequency_minutes` int NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `customer_code_rules` (
  `id` int NOT NULL AUTO_INCREMENT,
  `prefix` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'CST',
  `startingNumber` int NOT NULL DEFAULT '1001',
  `padding` int NOT NULL DEFAULT '4',
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `customer_documents` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `url` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `expiryDate` datetime(3) DEFAULT NULL,
  `customerId` int NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `CustomerDocument_customerId_fkey` (`customerId`),
  CONSTRAINT `CustomerDocument_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `customers` (
  `id` int NOT NULL AUTO_INCREMENT,
  `customerCode` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `companyName` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `address` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `email` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `website` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `phone` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `phoneCountryCode` varchar(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT '+971',
  `status` enum('ACTIVE','INACTIVE') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ACTIVE',
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  `trn` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `Customer_companyName_key` (`companyName`),
  UNIQUE KEY `Customer_customerCode_key` (`customerCode`),
  KEY `idx_status` (`status`),
  KEY `idx_createdAt` (`createdAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `daily_time_logs` (
  `id` int NOT NULL AUTO_INCREMENT,
  `date` datetime(3) NOT NULL,
  `assignmentId` int NOT NULL,
  `customerId` int DEFAULT NULL,
  `projectId` int DEFAULT NULL,
  `vehicleId` int DEFAULT NULL,
  `operatorId` int DEFAULT NULL,
  `materialId` int DEFAULT NULL,
  `labourTypeId` int DEFAULT NULL,
  `quantity` double DEFAULT NULL,
  `detourBlockId` int DEFAULT NULL,
  `resourceNameSnapshot` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `rateSnapshot` decimal(10,2) DEFAULT NULL,
  `workType` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `regularHours` double NOT NULL DEFAULT '0',
  `overtimeHours` double NOT NULL DEFAULT '0',
  `holidayHours` double NOT NULL DEFAULT '0',
  `isWeekend` tinyint(1) NOT NULL DEFAULT '0',
  `isHoliday` tinyint(1) NOT NULL DEFAULT '0',
  `autoGenerated` tinyint(1) NOT NULL DEFAULT '0',
  `remarks` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  `assignmentBlockId` int DEFAULT NULL,
  `blockType` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `isBillable` tinyint(1) NOT NULL DEFAULT '1',
  `isInternal` tinyint(1) NOT NULL DEFAULT '0',
  `workedHours` double NOT NULL DEFAULT '0',
  `operatorRateSnapshot` decimal(10,2) DEFAULT NULL,
  `isTimedShift` tinyint(1) NOT NULL DEFAULT '0',
  `shiftStartAt` datetime(3) DEFAULT NULL,
  `operatorRegularHours` decimal(6,2) DEFAULT NULL,
  `operatorOvertimeHours` decimal(6,2) DEFAULT NULL,
  `operatorHolidayHours` decimal(6,2) DEFAULT NULL,
  `operatorIsHoliday` tinyint(1) DEFAULT NULL,
  `labourMode` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `rentTypeSnapshot` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `DailyTimeLog_assignmentBlockId_date_key` (`assignmentBlockId`,`date`),
  KEY `DailyTimeLog_assignmentId_date_idx` (`assignmentId`,`date`),
  KEY `DailyTimeLog_vehicleId_date_idx` (`vehicleId`,`date`),
  KEY `DailyTimeLog_customerId_date_idx` (`customerId`,`date`),
  KEY `DailyTimeLog_projectId_fkey` (`projectId`),
  KEY `DailyTimeLog_operatorId_fkey` (`operatorId`),
  KEY `dtl_materialId_idx` (`materialId`),
  KEY `dtl_labourTypeId_idx` (`labourTypeId`),
  KEY `dtl_detourBlockId_idx` (`detourBlockId`),
  KEY `dtl_isInternal_idx` (`isInternal`),
  KEY `dtl_date_idx` (`date`),
  CONSTRAINT `DailyTimeLog_assignmentBlockId_fkey` FOREIGN KEY (`assignmentBlockId`) REFERENCES `assignment_blocks` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `DailyTimeLog_assignmentId_fkey` FOREIGN KEY (`assignmentId`) REFERENCES `assignments` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `DailyTimeLog_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `DailyTimeLog_operatorId_fkey` FOREIGN KEY (`operatorId`) REFERENCES `operators` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `DailyTimeLog_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `projects` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `DailyTimeLog_vehicleId_fkey` FOREIGN KEY (`vehicleId`) REFERENCES `vehicles` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `dtl_detourBlockId_fk` FOREIGN KEY (`detourBlockId`) REFERENCES `assignment_blocks` (`id`) ON DELETE SET NULL,
  CONSTRAINT `dtl_labourTypeId_fk` FOREIGN KEY (`labourTypeId`) REFERENCES `labours` (`id`) ON DELETE SET NULL,
  CONSTRAINT `dtl_materialId_fk` FOREIGN KEY (`materialId`) REFERENCES `materials` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `detour_service_templates` (
  `id` int NOT NULL AUTO_INCREMENT,
  `templateCode` varchar(50) NOT NULL,
  `name` varchar(255) NOT NULL,
  `vehicleCount` int NOT NULL DEFAULT '0',
  `operatorCount` int NOT NULL DEFAULT '0',
  `bundleCostEnabled` tinyint(1) NOT NULL DEFAULT '0',
  `bundleCostPerDay` decimal(10,2) NOT NULL DEFAULT '0.00',
  `status` enum('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `remarks` text,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `labourCount` int NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `detour_service_templates_templateCode_key` (`templateCode`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `detour_settings` (
  `id` int NOT NULL AUTO_INCREMENT,
  `codePrefix` varchar(20) NOT NULL DEFAULT 'DET',
  `startingNumber` int NOT NULL DEFAULT '1001',
  `numberPadding` int NOT NULL DEFAULT '4',
  `defaultBundleBilling` tinyint(1) NOT NULL DEFAULT '0',
  `updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `detour_template_requirements` (
  `id` int NOT NULL AUTO_INCREMENT,
  `templateId` int NOT NULL,
  `resourceType` enum('MATERIAL','LABOUR') NOT NULL,
  `resourceId` int NOT NULL,
  `quantity` double NOT NULL DEFAULT '1',
  PRIMARY KEY (`id`),
  KEY `dtr_templateId_idx` (`templateId`),
  CONSTRAINT `dtr_templateId_fk` FOREIGN KEY (`templateId`) REFERENCES `detour_service_templates` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `document_types` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `category` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `DocumentType_name_key` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `entity_code_settings` (
  `id` int NOT NULL AUTO_INCREMENT,
  `entityType` varchar(20) NOT NULL,
  `codePrefix` varchar(20) NOT NULL,
  `startingNumber` int NOT NULL DEFAULT '1',
  `numberPadding` int NOT NULL DEFAULT '4',
  `labourMode` varchar(20) DEFAULT NULL,
  `updatedAt` datetime(3) DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `labourOtEnabled` tinyint(1) NOT NULL DEFAULT '1',
  PRIMARY KEY (`id`),
  UNIQUE KEY `entityType` (`entityType`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `expense_types` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `isActive` tinyint(1) NOT NULL DEFAULT '1',
  `parentId` int DEFAULT NULL,
  `vatDefault` tinyint(1) NOT NULL DEFAULT '0',
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `ExpenseType_name_key` (`name`),
  KEY `ExpenseType_parentId_idx` (`parentId`),
  CONSTRAINT `ExpenseType_parentId_fkey` FOREIGN KEY (`parentId`) REFERENCES `expense_types` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `expenses` (
  `id` int NOT NULL AUTO_INCREMENT,
  `expenseCode` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `expenseTypeId` int NOT NULL,
  `date` datetime(3) NOT NULL,
  `amount` decimal(10,2) NOT NULL,
  `vehicleId` int DEFAULT NULL,
  `operatorId` int DEFAULT NULL,
  `projectId` int DEFAULT NULL,
  `assignmentId` int DEFAULT NULL,
  `description` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `attachmentUrl` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` enum('DRAFT','CONFIRMED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DRAFT',
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  `labourId` int DEFAULT NULL,
  `supplierId` int DEFAULT NULL,
  `supplierName` varchar(191) DEFAULT NULL,
  `supplierTrn` varchar(64) DEFAULT NULL,
  `vatApplicable` tinyint(1) NOT NULL DEFAULT '0',
  `vatPercentage` decimal(5,2) NOT NULL DEFAULT '0.00',
  `vatAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `totalAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`id`),
  UNIQUE KEY `Expense_expenseCode_key` (`expenseCode`),
  KEY `Expense_vehicleId_idx` (`vehicleId`),
  KEY `Expense_operatorId_idx` (`operatorId`),
  KEY `Expense_projectId_idx` (`projectId`),
  KEY `Expense_assignmentId_idx` (`assignmentId`),
  KEY `Expense_date_idx` (`date`),
  KEY `Expense_expenseTypeId_fkey` (`expenseTypeId`),
  KEY `expenses_labourId_fkey` (`labourId`),
  KEY `expenses_supplier_idx` (`supplierId`),
  CONSTRAINT `Expense_assignmentId_fkey` FOREIGN KEY (`assignmentId`) REFERENCES `assignments` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `Expense_expenseTypeId_fkey` FOREIGN KEY (`expenseTypeId`) REFERENCES `expense_types` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `Expense_operatorId_fkey` FOREIGN KEY (`operatorId`) REFERENCES `operators` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `Expense_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `projects` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `Expense_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `suppliers` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `Expense_vehicleId_fkey` FOREIGN KEY (`vehicleId`) REFERENCES `vehicles` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `expenses_labourId_fkey` FOREIGN KEY (`labourId`) REFERENCES `labours` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `expiry_reminder_logs` (
  `id` int NOT NULL AUTO_INCREMENT,
  `runId` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `tenantSubdomain` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `recipient` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `itemCount` int NOT NULL,
  `status` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `error` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `ExpiryReminderLog_runId_tenantSubdomain_idx` (`runId`,`tenantSubdomain`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `invoice_items` (
  `id` int NOT NULL AUTO_INCREMENT,
  `invoiceId` int NOT NULL,
  `description` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `quantity` decimal(10,2) NOT NULL DEFAULT '1.00',
  `unitPrice` decimal(10,2) NOT NULL DEFAULT '0.00',
  `total` decimal(10,2) NOT NULL DEFAULT '0.00',
  `holidayHours` double NOT NULL DEFAULT '0',
  `overtimeHours` double NOT NULL DEFAULT '0',
  `regularHours` double NOT NULL DEFAULT '0',
  `days` double NOT NULL DEFAULT '0',
  `blockType` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `vehicleId` int DEFAULT NULL,
  `detourBlockId` int DEFAULT NULL,
  `billedHours` double DEFAULT NULL,
  `labourMode` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `InvoiceItem_invoiceId_fkey` (`invoiceId`),
  KEY `InvoiceItem_vehicleId_fkey` (`vehicleId`),
  KEY `InvoiceItem_detourBlockId_fkey` (`detourBlockId`),
  CONSTRAINT `InvoiceItem_detourBlockId_fkey` FOREIGN KEY (`detourBlockId`) REFERENCES `assignment_blocks` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `InvoiceItem_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `invoices` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `InvoiceItem_vehicleId_fkey` FOREIGN KEY (`vehicleId`) REFERENCES `vehicles` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `invoice_settings` (
  `id` int NOT NULL AUTO_INCREMENT,
  `codePrefix` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'INV',
  `startingNumber` int NOT NULL DEFAULT '1',
  `numberPadding` int NOT NULL DEFAULT '5',
  `defaultDueDays` int NOT NULL DEFAULT '30',
  `showTimesheetReference` tinyint(1) NOT NULL DEFAULT '1',
  `lockTimesheetOnCreate` tinyint(1) NOT NULL DEFAULT '1',
  `updatedAt` datetime(3) NOT NULL,
  `defaultShowOperatorInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `defaultGroupDetourInPdf` tinyint(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `invoice_timesheets` (
  `id` int NOT NULL AUTO_INCREMENT,
  `invoiceId` int NOT NULL,
  `timesheetId` int NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `invoice_timesheets_timesheetId_key` (`timesheetId`),
  KEY `invoice_timesheets_invoiceId_idx` (`invoiceId`),
  CONSTRAINT `invoice_timesheets_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `invoices` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `invoice_timesheets_timesheetId_fkey` FOREIGN KEY (`timesheetId`) REFERENCES `timesheets` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `invoice_attachments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `invoiceId` int NOT NULL,
  `filePath` varchar(500) NOT NULL,
  `fileName` varchar(255) DEFAULT NULL,
  `isSignedTimesheet` tinyint(1) NOT NULL DEFAULT '0',
  `signatureDate` datetime DEFAULT NULL,
  `sortOrder` int NOT NULL DEFAULT '0',
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `invoice_attachments_invoiceId_idx` (`invoiceId`),
  CONSTRAINT `invoice_attachments_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `invoices` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `invoices` (
  `id` int NOT NULL AUTO_INCREMENT,
  `invoiceNumber` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `date` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `periodStart` datetime(3) DEFAULT NULL,
  `periodEnd` datetime(3) DEFAULT NULL,
  `status` enum('DRAFT','GENERATED','SENT','PAID','CANCELLED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DRAFT',
  `totalAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `customerId` int NOT NULL,
  `projectId` int DEFAULT NULL,
  `isInternal` tinyint(1) NOT NULL DEFAULT '0',
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  `timesheetId` int DEFAULT NULL,
  `dueDate` datetime(3) DEFAULT NULL,
  `notes` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `reference` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `grandTotal` decimal(12,2) NOT NULL DEFAULT '0.00',
  `subtotal` decimal(12,2) NOT NULL DEFAULT '0.00',
  `vatAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `vatEnabled` tinyint(1) NOT NULL DEFAULT '0',
  `vatPercentage` double NOT NULL DEFAULT '0',
  `adjustmentAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `adjustmentNote` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `attachmentPath` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `attachmentName` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `isSignedTimesheet` tinyint(1) NOT NULL DEFAULT '0',
  `signatureDate` date DEFAULT NULL,
  `lpoNumber` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `lpoAttachmentPath` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `lpoAttachmentName` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `terms` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `showOperatorInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `groupDetourInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `sentAt` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `Invoice_invoiceNumber_key` (`invoiceNumber`),
  UNIQUE KEY `Invoice_timesheetId_key` (`timesheetId`),
  KEY `Invoice_customerId_fkey` (`customerId`),
  KEY `Invoice_projectId_fkey` (`projectId`),
  KEY `invoices_date_status_idx` (`date`,`status`),
  CONSTRAINT `Invoice_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `Invoice_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `projects` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `Invoice_timesheetId_fkey` FOREIGN KEY (`timesheetId`) REFERENCES `timesheets` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `labour_document_types` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `LabourDocumentType_name_key` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `labour_documents` (
  `id` int NOT NULL AUTO_INCREMENT,
  `documentTypeId` int NOT NULL,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `url` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `expiryDate` datetime(3) DEFAULT NULL,
  `labourId` int NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `LabourDocument_documentTypeId_fkey` (`documentTypeId`),
  KEY `LabourDocument_labourId_fkey` (`labourId`),
  CONSTRAINT `LabourDocument_documentTypeId_fkey` FOREIGN KEY (`documentTypeId`) REFERENCES `labour_document_types` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `LabourDocument_labourId_fkey` FOREIGN KEY (`labourId`) REFERENCES `labours` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `labours` (
  `id` int NOT NULL AUTO_INCREMENT,
  `labourCode` varchar(50) NOT NULL,
  `labourType` varchar(255) NOT NULL,
  `totalQuantity` double NOT NULL DEFAULT '0',
  `costPerDay` decimal(10,2) NOT NULL DEFAULT '0.00',
  `status` enum('ACTIVE','INACTIVE','DISABLED','BLOCKED','ON_LEAVE') NOT NULL DEFAULT 'ACTIVE',
  `remarks` text,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `labourMode` enum('QUANTITY','PERSON') NOT NULL DEFAULT 'QUANTITY',
  `nationalityId` int DEFAULT NULL,
  `phoneCountryCode` varchar(10) DEFAULT '+971',
  `phoneNumber` varchar(50) DEFAULT NULL,
  `email` varchar(191) DEFAULT NULL,
  `address` text,
  `baseRateType` varchar(20) NOT NULL DEFAULT 'HOURLY',
  `hourlyRate` decimal(10,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`id`),
  UNIQUE KEY `labours_labourCode_key` (`labourCode`),
  KEY `idx_labours_mode` (`labourMode`),
  KEY `labours_nationalityId_fkey` (`nationalityId`),
  CONSTRAINT `labours_nationalityId_fkey` FOREIGN KEY (`nationalityId`) REFERENCES `nationalities` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `license_types` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `LicenseType_name_key` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `maintenance_types` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `isActive` tinyint(1) NOT NULL DEFAULT '1',
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  `isRoutine` tinyint(1) NOT NULL DEFAULT '0',
  `intervalDays` int DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `MaintenanceType_name_key` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `maintenances` (
  `id` int NOT NULL AUTO_INCREMENT,
  `maintenanceCode` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `vehicleId` int NOT NULL,
  `maintenanceTypeId` int NOT NULL,
  `description` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `startDate` datetime(3) NOT NULL,
  `endDate` datetime(3) DEFAULT NULL,
  `amount` decimal(10,2) DEFAULT NULL,
  `status` enum('SCHEDULED','IN_PROGRESS','COMPLETED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'SCHEDULED',
  `supplierId` int DEFAULT NULL,
  `supplierName` varchar(191) DEFAULT NULL,
  `supplierTrn` varchar(64) DEFAULT NULL,
  `vatApplicable` tinyint(1) NOT NULL DEFAULT '0',
  `vatPercentage` decimal(5,2) NOT NULL DEFAULT '0.00',
  `vatAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `totalAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `Maintenance_maintenanceCode_key` (`maintenanceCode`),
  KEY `Maintenance_vehicleId_idx` (`vehicleId`),
  KEY `Maintenance_status_idx` (`status`),
  KEY `Maintenance_startDate_idx` (`startDate`),
  KEY `Maintenance_maintenanceTypeId_fkey` (`maintenanceTypeId`),
  KEY `Maintenance_endDate_idx` (`endDate`),
  KEY `maintenances_supplier_idx` (`supplierId`),
  CONSTRAINT `Maintenance_maintenanceTypeId_fkey` FOREIGN KEY (`maintenanceTypeId`) REFERENCES `maintenance_types` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `Maintenance_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `suppliers` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `Maintenance_vehicleId_fkey` FOREIGN KEY (`vehicleId`) REFERENCES `vehicles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `materials` (
  `id` int NOT NULL AUTO_INCREMENT,
  `materialCode` varchar(50) NOT NULL,
  `name` varchar(255) NOT NULL,
  `totalQuantity` double NOT NULL DEFAULT '0',
  `costPerDay` decimal(10,2) NOT NULL DEFAULT '0.00',
  `status` enum('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `remarks` text,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `materials_materialCode_key` (`materialCode`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `nationalities` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `Nationality_name_key` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notification_settings` (
  `id` int NOT NULL AUTO_INCREMENT,
  `sendAssignmentToCustomer` tinyint(1) NOT NULL DEFAULT '0',
  `sendAssignmentToOwner` tinyint(1) NOT NULL DEFAULT '0',
  `sendAssignmentToThirdParty` tinyint(1) NOT NULL DEFAULT '0',
  `sendTimesheetToCustomer` tinyint(1) NOT NULL DEFAULT '0',
  `sendInvoiceToCustomer` tinyint(1) NOT NULL DEFAULT '0',
  `updatedAt` datetime(3) NOT NULL,
  `attachTimesheetWithInvoice` tinyint(1) NOT NULL DEFAULT '0',
  `enableExpiryNotifications` tinyint(1) NOT NULL DEFAULT '1',
  `operatorExpiryThresholds` json DEFAULT NULL,
  `vehicleExpiryThresholds` json DEFAULT NULL,
  `enableExpiryEmailReminders` tinyint(1) NOT NULL DEFAULT '0',
  `expiryReminderFrequency` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DAILY',
  `expiryReminderRecipients` json DEFAULT NULL,
  `expiryReminderSendTime` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '08:00',
  `lastExpiryReminderSentAt` datetime(3) DEFAULT NULL,
  `enableMaintenanceReminders` tinyint(1) NOT NULL DEFAULT '1',
  `maintenanceReminderThresholds` json DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `operator_code_rules` (
  `id` int NOT NULL AUTO_INCREMENT,
  `prefix` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'OPR',
  `startingNumber` int NOT NULL DEFAULT '1',
  `padding` int NOT NULL DEFAULT '4',
  `autoSelectOperatorCost` tinyint(1) NOT NULL DEFAULT '1',
  `defaultHourlyRate` decimal(10,2) DEFAULT NULL,
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `operator_document_types` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `OperatorDocumentType_name_key` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `operator_documents` (
  `id` int NOT NULL AUTO_INCREMENT,
  `documentTypeId` int NOT NULL,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `url` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `expiryDate` datetime(3) DEFAULT NULL,
  `operatorId` int NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `OperatorDocument_documentTypeId_fkey` (`documentTypeId`),
  KEY `OperatorDocument_operatorId_fkey` (`operatorId`),
  CONSTRAINT `OperatorDocument_documentTypeId_fkey` FOREIGN KEY (`documentTypeId`) REFERENCES `operator_document_types` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `OperatorDocument_operatorId_fkey` FOREIGN KEY (`operatorId`) REFERENCES `operators` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `operator_work_types` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL,
  `isBillable` tinyint(1) NOT NULL DEFAULT '1',
  `createdAt` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_operator_work_types_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `operators` (
  `id` int NOT NULL AUTO_INCREMENT,
  `operatorCode` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `nationalityId` int DEFAULT NULL,
  `phoneNumber` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `phoneCountryCode` varchar(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT '+971',
  `email` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `address` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `experienceYears` int DEFAULT NULL,
  `licenseNumber` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `licenseExpiry` datetime(3) DEFAULT NULL,
  `licenseIssueDate` datetime(3) DEFAULT NULL,
  `licenseTypeId` int NOT NULL,
  `status` enum('ACTIVE','INACTIVE','DISABLED','BLOCKED','ON_LEAVE') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ACTIVE',
  `baseRateType` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'HOURLY',
  `hourlyRate` decimal(10,2) NOT NULL DEFAULT '0.00',
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `Operator_operatorCode_key` (`operatorCode`),
  KEY `Operator_nationalityId_fkey` (`nationalityId`),
  KEY `Operator_licenseTypeId_fkey` (`licenseTypeId`),
  KEY `idx_status` (`status`),
  KEY `idx_createdAt` (`createdAt`),
  CONSTRAINT `Operator_licenseTypeId_fkey` FOREIGN KEY (`licenseTypeId`) REFERENCES `license_types` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `Operator_nationalityId_fkey` FOREIGN KEY (`nationalityId`) REFERENCES `nationalities` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `permissions` (
  `id` int NOT NULL AUTO_INCREMENT,
  `module` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `action` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `description` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `permissions_module_action_key` (`module`,`action`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `project_code_rules` (
  `id` int NOT NULL AUTO_INCREMENT,
  `prefix` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'PRJ',
  `startingNumber` int NOT NULL DEFAULT '1001',
  `padding` int NOT NULL DEFAULT '4',
  `defaultBilling` enum('DAILY','HOURLY','MONTHLY') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DAILY',
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `projects` (
  `id` int NOT NULL AUTO_INCREMENT,
  `projectCode` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `location` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` enum('ACTIVE','INACTIVE','COMPLETED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ACTIVE',
  `customerId` int NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  `billingCycle` enum('DAILY','HOURLY','MONTHLY') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DAILY',
  `lpoNumber` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `lpoAttachmentPath` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `lpoAttachmentName` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `fullDayHours` double DEFAULT NULL,
  `overtimeStartsAfter` double DEFAULT NULL,
  `description` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  PRIMARY KEY (`id`),
  UNIQUE KEY `Project_customerId_name_key` (`customerId`,`name`),
  UNIQUE KEY `Project_projectCode_key` (`projectCode`),
  CONSTRAINT `Project_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `quote_items` (
  `id` int NOT NULL AUTO_INCREMENT,
  `quoteId` int NOT NULL,
  `sortOrder` int NOT NULL DEFAULT '0',
  `resourceType` enum('VEHICLE','OPERATOR','MATERIAL','LABOUR','DETOUR') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `vehicleId` int DEFAULT NULL,
  `vehicleModelId` int DEFAULT NULL,
  `operatorId` int DEFAULT NULL,
  `materialId` int DEFAULT NULL,
  `labourTypeId` int DEFAULT NULL,
  `detourTemplateId` int DEFAULT NULL,
  `parentItemId` int DEFAULT NULL,
  `description` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `narration` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `unit` enum('HOUR','DAY') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DAY',
  `quantity` decimal(10,2) NOT NULL DEFAULT '1.00',
  `unitPrice` decimal(10,2) NOT NULL DEFAULT '0.00',
  `withOperator` tinyint(1) NOT NULL DEFAULT '0',
  `operatorRate` decimal(10,2) NOT NULL DEFAULT '0.00',
  `operatorAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `discountType` enum('PERCENT','AMOUNT') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `discountValue` decimal(12,2) NOT NULL DEFAULT '0.00',
  `discountAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `lineNet` decimal(12,2) NOT NULL DEFAULT '0.00',
  `vatPercentage` double NOT NULL DEFAULT '0',
  `vatAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `lineTotal` decimal(12,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`id`),
  KEY `QuoteItem_quoteId_fkey` (`quoteId`),
  KEY `QuoteItem_vehicleId_fkey` (`vehicleId`),
  KEY `QuoteItem_vehicleModelId_fkey` (`vehicleModelId`),
  KEY `QuoteItem_operatorId_fkey` (`operatorId`),
  KEY `QuoteItem_materialId_fkey` (`materialId`),
  KEY `QuoteItem_labourTypeId_fkey` (`labourTypeId`),
  KEY `QuoteItem_detourTemplateId_fkey` (`detourTemplateId`),
  CONSTRAINT `QuoteItem_detourTemplateId_fkey` FOREIGN KEY (`detourTemplateId`) REFERENCES `detour_service_templates` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `QuoteItem_labourTypeId_fkey` FOREIGN KEY (`labourTypeId`) REFERENCES `labours` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `QuoteItem_materialId_fkey` FOREIGN KEY (`materialId`) REFERENCES `materials` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `QuoteItem_operatorId_fkey` FOREIGN KEY (`operatorId`) REFERENCES `operators` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `QuoteItem_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `quotes` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `QuoteItem_vehicleId_fkey` FOREIGN KEY (`vehicleId`) REFERENCES `vehicles` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `QuoteItem_vehicleModelId_fkey` FOREIGN KEY (`vehicleModelId`) REFERENCES `vehicle_models` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `quote_settings` (
  `id` int NOT NULL AUTO_INCREMENT,
  `codePrefix` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'QUO',
  `startingNumber` int NOT NULL DEFAULT '1',
  `numberPadding` int NOT NULL DEFAULT '5',
  `defaultValidityDays` int NOT NULL DEFAULT '30',
  `defaultTerms` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `defaultShowOperatorInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `defaultGroupDetourInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `defaultShowInDaysInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `defaultShowNarrationInPdf` tinyint(1) NOT NULL DEFAULT '1',
  `updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `quotes` (
  `id` int NOT NULL AUTO_INCREMENT,
  `quoteNumber` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `revision` int NOT NULL DEFAULT '1',
  `parentQuoteId` int DEFAULT NULL,
  `isCurrent` tinyint(1) NOT NULL DEFAULT '1',
  `date` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `validUntil` date DEFAULT NULL,
  `status` enum('DRAFT','EXPORTED','SENT','ACCEPTED','REJECTED','SUPERSEDED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DRAFT',
  `customerId` int NOT NULL,
  `projectId` int DEFAULT NULL,
  `reference` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `subject` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `notes` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `terms` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `fullDayHoursSnapshot` double NOT NULL DEFAULT '8',
  `discountType` enum('PERCENT','AMOUNT') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `discountValue` decimal(12,2) NOT NULL DEFAULT '0.00',
  `discountAmount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `subtotal` decimal(12,2) NOT NULL DEFAULT '0.00',
  `vatEnabled` tinyint(1) NOT NULL DEFAULT '0',
  `vatTotal` decimal(12,2) NOT NULL DEFAULT '0.00',
  `grandTotal` decimal(12,2) NOT NULL DEFAULT '0.00',
  `showOperatorInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `groupDetourInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `showInDaysInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `showNarrationInPdf` tinyint(1) NOT NULL DEFAULT '1',
  `exportedAt` datetime DEFAULT NULL,
  `sentAt` datetime DEFAULT NULL,
  `acceptedAt` datetime DEFAULT NULL,
  `rejectedAt` datetime DEFAULT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `Quote_quoteNumber_revision_key` (`quoteNumber`,`revision`),
  KEY `Quote_customerId_fkey` (`customerId`),
  KEY `Quote_projectId_fkey` (`projectId`),
  KEY `Quote_parentQuoteId_fkey` (`parentQuoteId`),
  CONSTRAINT `Quote_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `Quote_parentQuoteId_fkey` FOREIGN KEY (`parentQuoteId`) REFERENCES `quotes` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `Quote_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `projects` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `registration_authorities` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `RegistrationAuthority_name_key` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `role_permissions` (
  `id` int NOT NULL AUTO_INCREMENT,
  `roleId` int NOT NULL,
  `permissionId` int NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `role_permissions_roleId_permissionId_key` (`roleId`,`permissionId`),
  KEY `role_permissions_permissionId_fkey` (`permissionId`),
  CONSTRAINT `role_permissions_permissionId_fkey` FOREIGN KEY (`permissionId`) REFERENCES `permissions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `role_permissions_roleId_fkey` FOREIGN KEY (`roleId`) REFERENCES `roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `roles` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `description` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `isSystem` tinyint(1) NOT NULL DEFAULT '0',
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `roles_name_key` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `security_settings` (
  `id` int NOT NULL AUTO_INCREMENT,
  `minPasswordLength` int NOT NULL DEFAULT '8',
  `requireUppercase` tinyint(1) NOT NULL DEFAULT '1',
  `requireLowercase` tinyint(1) NOT NULL DEFAULT '1',
  `requireNumber` tinyint(1) NOT NULL DEFAULT '1',
  `requireSpecialCharacter` tinyint(1) NOT NULL DEFAULT '0',
  `maxFailedLoginAttempts` int NOT NULL DEFAULT '5',
  `lockoutDurationMinutes` int NOT NULL DEFAULT '30',
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `smtp_settings` (
  `id` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `host` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `port` int NOT NULL,
  `username` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `password` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `fromEmail` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `fromName` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `secure` tinyint(1) NOT NULL DEFAULT '0',
  `updatedAt` datetime(3) NOT NULL,
  `provider` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'SMTP',
  `apiKey` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `storage_usage_stats` (
  `id` int NOT NULL,
  `bytesUsed` bigint NOT NULL DEFAULT '0',
  `fileCount` int NOT NULL DEFAULT '0',
  `lastRecalculatedAt` datetime(3) DEFAULT NULL,
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `timesheet_assignments` (
  `timesheetId` int NOT NULL,
  `assignmentId` int NOT NULL,
  PRIMARY KEY (`timesheetId`,`assignmentId`),
  KEY `timesheet_assignments_assignmentId_fk` (`assignmentId`),
  CONSTRAINT `timesheet_assignments_assignmentId_fk` FOREIGN KEY (`assignmentId`) REFERENCES `assignments` (`id`) ON DELETE CASCADE,
  CONSTRAINT `timesheet_assignments_timesheetId_fk` FOREIGN KEY (`timesheetId`) REFERENCES `timesheets` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `timesheet_lines` (
  `id` int NOT NULL AUTO_INCREMENT,
  `timesheetId` int NOT NULL,
  `blockType` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `isBillable` tinyint(1) NOT NULL DEFAULT '1',
  `date` datetime(3) NOT NULL,
  `vehicleId` int DEFAULT NULL,
  `operatorId` int DEFAULT NULL,
  `materialId` int DEFAULT NULL,
  `labourTypeId` int DEFAULT NULL,
  `quantity` double DEFAULT NULL,
  `detourBlockId` int DEFAULT NULL,
  `resourceNameSnapshot` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `rateSnapshot` decimal(10,2) DEFAULT NULL,
  `regularHours` double NOT NULL DEFAULT '0',
  `overtimeHours` double NOT NULL DEFAULT '0',
  `holidayHours` double NOT NULL DEFAULT '0',
  `totalHours` double NOT NULL DEFAULT '0',
  `calculatedAmount` decimal(10,2) NOT NULL DEFAULT '0.00',
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  `assignmentBlockId` int DEFAULT NULL,
  `billedHours` double DEFAULT NULL,
  `labourMode` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `rentTypeSnapshot` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `TimesheetLine_timesheetId_fkey` (`timesheetId`),
  KEY `TimesheetLine_vehicleId_fkey` (`vehicleId`),
  KEY `TimesheetLine_operatorId_fkey` (`operatorId`),
  KEY `tsl_materialId_idx` (`materialId`),
  KEY `tsl_labourTypeId_idx` (`labourTypeId`),
  KEY `tsl_detourBlockId_idx` (`detourBlockId`),
  CONSTRAINT `TimesheetLine_operatorId_fkey` FOREIGN KEY (`operatorId`) REFERENCES `operators` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `TimesheetLine_timesheetId_fkey` FOREIGN KEY (`timesheetId`) REFERENCES `timesheets` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `TimesheetLine_vehicleId_fkey` FOREIGN KEY (`vehicleId`) REFERENCES `vehicles` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `tsl_detourBlockId_fk` FOREIGN KEY (`detourBlockId`) REFERENCES `assignment_blocks` (`id`) ON DELETE SET NULL,
  CONSTRAINT `tsl_labourTypeId_fk` FOREIGN KEY (`labourTypeId`) REFERENCES `labours` (`id`) ON DELETE SET NULL,
  CONSTRAINT `tsl_materialId_fk` FOREIGN KEY (`materialId`) REFERENCES `materials` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `timesheet_settings` (
  `id` int NOT NULL AUTO_INCREMENT,
  `codePrefix` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'TS',
  `startingNumber` int NOT NULL DEFAULT '1',
  `numberPadding` int NOT NULL DEFAULT '5',
  `allowRegenerationBeforeInvoice` tinyint(1) NOT NULL DEFAULT '1',
  `lockTimesheetAfterInvoice` tinyint(1) NOT NULL DEFAULT '1',
  `updatedAt` datetime(3) NOT NULL,
  `hideCompletedAssignments` tinyint(1) NOT NULL DEFAULT '0',
  `defaultIncludeVehicleDetailsInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `defaultIncludeOperatorInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `defaultIncludeShiftTimeInPdf` tinyint(1) NOT NULL DEFAULT '1',
  `defaultIncludeBilledHoursInPdf` tinyint(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `timesheets` (
  `id` int NOT NULL AUTO_INCREMENT,
  `timesheetCode` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `customerId` int DEFAULT NULL,
  `projectId` int DEFAULT NULL,
  `isInternal` tinyint(1) NOT NULL DEFAULT '0',
  `periodStart` datetime(3) NOT NULL,
  `periodEnd` datetime(3) NOT NULL,
  `status` enum('DRAFT','EXPORTED','INVOICED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DRAFT',
  `standardRateMultiplier` double NOT NULL DEFAULT '1',
  `overtimeMultiplier` double NOT NULL DEFAULT '1.5',
  `holidayMultiplier` double NOT NULL DEFAULT '2',
  `generatedBy` int DEFAULT NULL,
  `generatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  `approvalNote` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `notes` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `approvedAt` datetime(3) DEFAULT NULL,
  `approvedBy` int DEFAULT NULL,
  `lpoNumber` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `lpoAttachmentPath` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `lpoAttachmentName` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `viewMode` enum('DETAILED','GROUP_BY_RESOURCE','GROUP_BY_VEHICLE_TYPE','GROUP_BY_OPERATOR','GROUP_BY_DETOUR','BUNDLE_SUMMARY') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DETAILED',
  `includeVehicleDetailsInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `includeOperatorInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `isSignedTimesheet` tinyint(1) NOT NULL DEFAULT '0',
  `signatureDate` date DEFAULT NULL,
  `attachmentPath` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `attachmentName` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `includeShiftTimeInPdf` tinyint(1) NOT NULL DEFAULT '1',
  `includeBilledHoursInPdf` tinyint(1) NOT NULL DEFAULT '0',
  `labourOtEnabled` tinyint(1) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `Timesheet_timesheetCode_key` (`timesheetCode`),
  KEY `Timesheet_customerId_projectId_periodStart_periodEnd_idx` (`customerId`,`projectId`,`periodStart`,`periodEnd`),
  KEY `Timesheet_projectId_fkey` (`projectId`),
  KEY `Timesheet_approvedBy_fkey` (`approvedBy`),
  KEY `timesheets_period_idx` (`periodStart`,`periodEnd`),
  CONSTRAINT `Timesheet_approvedBy_fkey` FOREIGN KEY (`approvedBy`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `Timesheet_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `Timesheet_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `projects` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `users` (
  `id` int NOT NULL AUTO_INCREMENT,
  `email` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `password` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `phone` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `roleId` int DEFAULT NULL,
  `status` enum('ACTIVE','INACTIVE','SUSPENDED') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ACTIVE',
  `lastLogin` datetime(3) DEFAULT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  `avatarUrl` text COLLATE utf8mb4_unicode_ci,
  `failedLoginCount` int NOT NULL DEFAULT '0',
  `lastFailedLoginAt` datetime(3) DEFAULT NULL,
  `lockedAt` datetime(3) DEFAULT NULL,
  `lockedReason` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `mustChangePassword` tinyint(1) NOT NULL DEFAULT '0',
  `isSystem` tinyint(1) NOT NULL DEFAULT '0',
  `isHidden` tinyint(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `User_email_key` (`email`),
  KEY `User_roleId_fkey` (`roleId`),
  CONSTRAINT `User_roleId_fkey` FOREIGN KEY (`roleId`) REFERENCES `roles` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `vehicle_brands` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `typeId` int DEFAULT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `VehicleBrand_name_typeId_key` (`name`,`typeId`),
  KEY `VehicleBrand_typeId_fkey` (`typeId`),
  CONSTRAINT `VehicleBrand_typeId_fkey` FOREIGN KEY (`typeId`) REFERENCES `vehicle_types` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `vehicle_code_rules` (
  `id` int NOT NULL AUTO_INCREMENT,
  `prefix` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'VEH',
  `startingNumber` int NOT NULL DEFAULT '1001',
  `padding` int NOT NULL DEFAULT '4',
  `autoSelectRent` tinyint(1) NOT NULL DEFAULT '1',
  `defaultRentCycle` enum('DAILY','HOURLY','MONTHLY') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DAILY',
  `fullDayHours` int NOT NULL DEFAULT '24',
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `vehicle_documents` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `url` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `expiryDate` datetime(3) DEFAULT NULL,
  `vehicleId` int NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `documentTypeId` int DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `VehicleDocument_vehicleId_fkey` (`vehicleId`),
  KEY `fk_vd_document_type` (`documentTypeId`),
  CONSTRAINT `fk_vd_document_type` FOREIGN KEY (`documentTypeId`) REFERENCES `document_types` (`id`) ON DELETE SET NULL,
  CONSTRAINT `VehicleDocument_vehicleId_fkey` FOREIGN KEY (`vehicleId`) REFERENCES `vehicles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `vehicle_models` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `brandId` int NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `VehicleModel_brandId_name_key` (`brandId`,`name`),
  CONSTRAINT `VehicleModel_brandId_fkey` FOREIGN KEY (`brandId`) REFERENCES `vehicle_brands` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `vehicle_types` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `VehicleType_name_key` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `vehicles` (
  `id` int NOT NULL AUTO_INCREMENT,
  `vehicleCode` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `typeId` int NOT NULL,
  `brandId` int DEFAULT NULL,
  `modelId` int DEFAULT NULL,
  `manufacturingYear` int NOT NULL,
  `regNo` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `registrationDate` datetime(3) DEFAULT NULL,
  `registrationExpiry` datetime(3) DEFAULT NULL,
  `registrationAuthorityId` int DEFAULT NULL,
  `countryOfRegistration` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'UAE',
  `status` enum('ACTIVE','UNDER_MAINTENANCE','EXPIRED_REGISTRATION','INACTIVE') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ACTIVE',
  `ownership` enum('OWN','THIRD_PARTY') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'OWN',
  `thirdPartyOwnerName` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `thirdPartyOwnerCompany` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `thirdPartyContact` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `thirdPartyEmail` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `thirdPartyAgreementName` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `thirdPartyAgreementUrl` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `thirdPartyContractStart` datetime(3) DEFAULT NULL,
  `thirdPartyContractEnd` datetime(3) DEFAULT NULL,
  `supplierId` int DEFAULT NULL,
  `payoutMethod` enum('FIXED_RATE','PERCENT_OF_BILLED','FIXED_MONTHLY') DEFAULT NULL,
  `payoutRateType` enum('DAILY','HOURLY') DEFAULT NULL,
  `payoutRate` decimal(12,2) DEFAULT NULL,
  `payoutPercentage` decimal(6,2) DEFAULT NULL,
  `payoutMonthlyAmount` decimal(12,2) DEFAULT NULL,
  `baseRentType` enum('DAILY','HOURLY','MONTHLY') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DAILY',
  `baseRentAmount` decimal(10,2) NOT NULL DEFAULT '0.00',
  `defaultRentCycle` enum('DAILY','HOURLY','MONTHLY') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DAILY',
  `fuelType` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `capacity` decimal(10,2) DEFAULT NULL,
  `remarks` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `mfgCompany` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` datetime(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `Vehicle_vehicleCode_key` (`vehicleCode`),
  KEY `Vehicle_typeId_fkey` (`typeId`),
  KEY `vehicles_supplier_idx` (`supplierId`),
  KEY `Vehicle_brandId_fkey` (`brandId`),
  KEY `Vehicle_modelId_fkey` (`modelId`),
  KEY `Vehicle_registrationAuthorityId_fkey` (`registrationAuthorityId`),
  KEY `idx_status` (`status`),
  KEY `idx_createdAt` (`createdAt`),
  CONSTRAINT `Vehicle_brandId_fkey` FOREIGN KEY (`brandId`) REFERENCES `vehicle_brands` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `Vehicle_modelId_fkey` FOREIGN KEY (`modelId`) REFERENCES `vehicle_models` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `Vehicle_registrationAuthorityId_fkey` FOREIGN KEY (`registrationAuthorityId`) REFERENCES `registration_authorities` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `Vehicle_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `suppliers` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `Vehicle_typeId_fkey` FOREIGN KEY (`typeId`) REFERENCES `vehicle_types` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================== Section 2: upgrade of pre-existing tables ==============================
-- Each block adds ONE column only when it is missing. Helper pattern:
--   SET @s = (SELECT IF(COUNT(*) = 0, '<ALTER ...>', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE ...);
--   PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `blockType` enum(''VEHICLE'',''OPERATOR'',''MATERIAL'',''LABOUR'',''DETOUR'') NOT NULL DEFAULT ''VEHICLE''', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'blockType');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `materialId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'materialId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `labourTypeId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'labourTypeId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `quantity` double NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'quantity');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `detourTemplateId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'detourTemplateId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `defaultHours` double NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'defaultHours');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `bundleBilling` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'bundleBilling');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `detourBlockId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'detourBlockId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `workType` varchar(100) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'workType');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `isBillable` tinyint(1) NOT NULL DEFAULT 1', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'isBillable');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `bundlePrice` decimal(10,2) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'bundlePrice');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `isTimedShift` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'isTimedShift');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `shiftStartTime` time NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'shiftStartTime');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD COLUMN `shiftDurationHours` decimal(4,2) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND COLUMN_NAME = 'shiftDurationHours');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignments` ADD COLUMN `isInternal` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignments' AND COLUMN_NAME = 'isInternal');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `branding_settings` ADD COLUMN `slogan` varchar(500) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'branding_settings' AND COLUMN_NAME = 'slogan');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `branding_settings` ADD COLUMN `loginBrandName` varchar(255) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'branding_settings' AND COLUMN_NAME = 'loginBrandName');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `company_settings` ADD COLUMN `phoneCountryCode` varchar(10) NOT NULL DEFAULT ''+971''', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'company_settings' AND COLUMN_NAME = 'phoneCountryCode');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `contact_persons` ADD COLUMN `phoneCountryCode` varchar(10) NULL DEFAULT ''+971''', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contact_persons' AND COLUMN_NAME = 'phoneCountryCode');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `customers` ADD COLUMN `phoneCountryCode` varchar(10) NULL DEFAULT ''+971''', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customers' AND COLUMN_NAME = 'phoneCountryCode');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `customers` ADD COLUMN `trn` varchar(255) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customers' AND COLUMN_NAME = 'trn');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `materialId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'materialId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `labourTypeId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'labourTypeId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `quantity` double NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'quantity');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `detourBlockId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'detourBlockId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `resourceNameSnapshot` varchar(500) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'resourceNameSnapshot');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `rateSnapshot` decimal(10,2) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'rateSnapshot');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `blockType` varchar(20) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'blockType');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `isBillable` tinyint(1) NOT NULL DEFAULT 1', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'isBillable');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `isInternal` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'isInternal');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `operatorRateSnapshot` decimal(10,2) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'operatorRateSnapshot');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `isTimedShift` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'isTimedShift');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `shiftStartAt` datetime(3) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'shiftStartAt');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `operatorRegularHours` decimal(6,2) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'operatorRegularHours');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `operatorOvertimeHours` decimal(6,2) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'operatorOvertimeHours');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `operatorHolidayHours` decimal(6,2) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'operatorHolidayHours');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `operatorIsHoliday` tinyint(1) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'operatorIsHoliday');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `labourMode` varchar(10) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'labourMode');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD COLUMN `rentTypeSnapshot` varchar(10) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'rentTypeSnapshot');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `expenses` ADD COLUMN `labourId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'expenses' AND COLUMN_NAME = 'labourId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoice_items` ADD COLUMN `days` double NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_items' AND COLUMN_NAME = 'days');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoice_items` ADD COLUMN `blockType` varchar(20) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_items' AND COLUMN_NAME = 'blockType');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoice_items` ADD COLUMN `vehicleId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_items' AND COLUMN_NAME = 'vehicleId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoice_items` ADD COLUMN `detourBlockId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_items' AND COLUMN_NAME = 'detourBlockId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoice_items` ADD COLUMN `billedHours` double NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_items' AND COLUMN_NAME = 'billedHours');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoice_items` ADD COLUMN `labourMode` varchar(10) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_items' AND COLUMN_NAME = 'labourMode');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoice_settings` ADD COLUMN `defaultShowOperatorInPdf` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_settings' AND COLUMN_NAME = 'defaultShowOperatorInPdf');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoice_settings` ADD COLUMN `defaultGroupDetourInPdf` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_settings' AND COLUMN_NAME = 'defaultGroupDetourInPdf');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoices` ADD COLUMN `isInternal` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'isInternal');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoices` ADD COLUMN `attachmentPath` varchar(500) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'attachmentPath');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoices` ADD COLUMN `attachmentName` varchar(255) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'attachmentName');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoices` ADD COLUMN `isSignedTimesheet` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'isSignedTimesheet');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoices` ADD COLUMN `signatureDate` date NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'signatureDate');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoices` ADD COLUMN `lpoNumber` varchar(100) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'lpoNumber');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoices` ADD COLUMN `lpoAttachmentPath` varchar(500) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'lpoAttachmentPath');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoices` ADD COLUMN `lpoAttachmentName` varchar(255) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'lpoAttachmentName');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoices` ADD COLUMN `terms` text NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'terms');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoices` ADD COLUMN `showOperatorInPdf` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'showOperatorInPdf');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoices` ADD COLUMN `groupDetourInPdf` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'groupDetourInPdf');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `invoices` ADD COLUMN `sentAt` datetime NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'sentAt');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `operators` ADD COLUMN `phoneCountryCode` varchar(10) NULL DEFAULT ''+971''', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'operators' AND COLUMN_NAME = 'phoneCountryCode');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `projects` ADD COLUMN `lpoNumber` varchar(100) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'projects' AND COLUMN_NAME = 'lpoNumber');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `projects` ADD COLUMN `lpoAttachmentPath` varchar(500) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'projects' AND COLUMN_NAME = 'lpoAttachmentPath');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `projects` ADD COLUMN `lpoAttachmentName` varchar(255) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'projects' AND COLUMN_NAME = 'lpoAttachmentName');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `projects` ADD COLUMN `fullDayHours` double NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'projects' AND COLUMN_NAME = 'fullDayHours');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `projects` ADD COLUMN `overtimeStartsAfter` double NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'projects' AND COLUMN_NAME = 'overtimeStartsAfter');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `projects` ADD COLUMN `description` text NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'projects' AND COLUMN_NAME = 'description');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD COLUMN `blockType` varchar(20) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'blockType');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD COLUMN `isBillable` tinyint(1) NOT NULL DEFAULT 1', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'isBillable');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD COLUMN `materialId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'materialId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD COLUMN `labourTypeId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'labourTypeId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD COLUMN `quantity` double NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'quantity');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD COLUMN `detourBlockId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'detourBlockId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD COLUMN `resourceNameSnapshot` varchar(500) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'resourceNameSnapshot');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD COLUMN `rateSnapshot` decimal(10,2) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'rateSnapshot');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD COLUMN `assignmentBlockId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'assignmentBlockId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD COLUMN `billedHours` double NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'billedHours');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD COLUMN `labourMode` varchar(10) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'labourMode');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD COLUMN `rentTypeSnapshot` varchar(10) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'rentTypeSnapshot');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_settings` ADD COLUMN `hideCompletedAssignments` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_settings' AND COLUMN_NAME = 'hideCompletedAssignments');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_settings` ADD COLUMN `defaultIncludeVehicleDetailsInPdf` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_settings' AND COLUMN_NAME = 'defaultIncludeVehicleDetailsInPdf');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_settings` ADD COLUMN `defaultIncludeOperatorInPdf` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_settings' AND COLUMN_NAME = 'defaultIncludeOperatorInPdf');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_settings` ADD COLUMN `defaultIncludeShiftTimeInPdf` tinyint(1) NOT NULL DEFAULT 1', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_settings' AND COLUMN_NAME = 'defaultIncludeShiftTimeInPdf');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_settings` ADD COLUMN `defaultIncludeBilledHoursInPdf` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_settings' AND COLUMN_NAME = 'defaultIncludeBilledHoursInPdf');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `isInternal` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'isInternal');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `notes` text NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'notes');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `lpoNumber` varchar(100) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'lpoNumber');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `lpoAttachmentPath` varchar(500) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'lpoAttachmentPath');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `lpoAttachmentName` varchar(255) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'lpoAttachmentName');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `viewMode` enum(''DETAILED'',''GROUP_BY_RESOURCE'',''GROUP_BY_VEHICLE_TYPE'',''GROUP_BY_OPERATOR'',''GROUP_BY_DETOUR'',''BUNDLE_SUMMARY'') NOT NULL DEFAULT ''DETAILED''', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'viewMode');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `includeVehicleDetailsInPdf` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'includeVehicleDetailsInPdf');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `includeOperatorInPdf` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'includeOperatorInPdf');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `isSignedTimesheet` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'isSignedTimesheet');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `signatureDate` date NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'signatureDate');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `attachmentPath` varchar(500) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'attachmentPath');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `attachmentName` varchar(255) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'attachmentName');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `includeShiftTimeInPdf` tinyint(1) NOT NULL DEFAULT 1', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'includeShiftTimeInPdf');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `includeBilledHoursInPdf` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'includeBilledHoursInPdf');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` ADD COLUMN `labourOtEnabled` tinyint(1) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'labourOtEnabled');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `users` ADD COLUMN `isSystem` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'isSystem');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `users` ADD COLUMN `isHidden` tinyint(1) NOT NULL DEFAULT 0', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'isHidden');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `vehicle_documents` ADD COLUMN `documentTypeId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'vehicle_documents' AND COLUMN_NAME = 'documentTypeId');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- labours person-mode: widen status enum, index and foreign keys

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `labours` MODIFY COLUMN `status` ENUM(''ACTIVE'',''INACTIVE'',''DISABLED'',''BLOCKED'',''ON_LEAVE'') NOT NULL DEFAULT ''ACTIVE''', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'labours' AND COLUMN_NAME = 'status' AND COLUMN_TYPE LIKE '%ON_LEAVE%');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `labours` ADD INDEX `idx_labours_mode` (`labourMode`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'labours' AND INDEX_NAME = 'idx_labours_mode');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `labours` ADD CONSTRAINT `labours_nationalityId_fkey` FOREIGN KEY (`nationalityId`) REFERENCES `nationalities` (`id`) ON DELETE SET NULL ON UPDATE CASCADE', 'DO 0') FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'labours' AND CONSTRAINT_NAME = 'labours_nationalityId_fkey');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `expenses` ADD CONSTRAINT `expenses_labourId_fkey` FOREIGN KEY (`labourId`) REFERENCES `labours` (`id`) ON DELETE SET NULL ON UPDATE CASCADE', 'DO 0') FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'expenses' AND CONSTRAINT_NAME = 'expenses_labourId_fkey');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- Column definition changes made since the older baseline (nullability / type); run only when the column still has the old definition.

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignments` MODIFY COLUMN `customerId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignments' AND COLUMN_NAME = 'customerId' AND COLUMN_TYPE = 'int' AND IS_NULLABLE = 'YES');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `branding_settings` MODIFY COLUMN `appName` varchar(255) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'branding_settings' AND COLUMN_NAME = 'appName' AND COLUMN_TYPE = 'varchar(255)' AND IS_NULLABLE = 'YES');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `branding_settings` MODIFY COLUMN `faviconUrl` longtext NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'branding_settings' AND COLUMN_NAME = 'faviconUrl' AND COLUMN_TYPE = 'longtext' AND IS_NULLABLE = 'YES');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `branding_settings` MODIFY COLUMN `logoUrl` longtext NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'branding_settings' AND COLUMN_NAME = 'logoUrl' AND COLUMN_TYPE = 'longtext' AND IS_NULLABLE = 'YES');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `branding_settings` MODIFY COLUMN `metaDescription` text NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'branding_settings' AND COLUMN_NAME = 'metaDescription' AND COLUMN_TYPE = 'text' AND IS_NULLABLE = 'YES');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `company_settings` MODIFY COLUMN `logoUrl` longtext NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'company_settings' AND COLUMN_NAME = 'logoUrl' AND COLUMN_TYPE = 'longtext' AND IS_NULLABLE = 'YES');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `company_settings` MODIFY COLUMN `pdfLogoUrl` longtext NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'company_settings' AND COLUMN_NAME = 'pdfLogoUrl' AND COLUMN_TYPE = 'longtext' AND IS_NULLABLE = 'YES');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` MODIFY COLUMN `customerId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'customerId' AND COLUMN_TYPE = 'int' AND IS_NULLABLE = 'YES');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` MODIFY COLUMN `vehicleId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND COLUMN_NAME = 'vehicleId' AND COLUMN_TYPE = 'int' AND IS_NULLABLE = 'YES');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` MODIFY COLUMN `vehicleId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND COLUMN_NAME = 'vehicleId' AND COLUMN_TYPE = 'int' AND IS_NULLABLE = 'YES');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheets` MODIFY COLUMN `customerId` int NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'customerId' AND COLUMN_TYPE = 'int' AND IS_NULLABLE = 'YES');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `vehicle_documents` MODIFY COLUMN `name` varchar(191) NULL DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'vehicle_documents' AND COLUMN_NAME = 'name' AND COLUMN_TYPE = 'varchar(191)' AND IS_NULLABLE = 'YES');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- Non-unique indexes added since the older baseline (performance only). Foreign keys and UNIQUE indexes are intentionally not retro-fitted to existing data.

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD INDEX `ab_detourBlockId_idx` (`detourBlockId`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND INDEX_NAME = 'ab_detourBlockId_idx');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD INDEX `ab_detourTemplateId_idx` (`detourTemplateId`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND INDEX_NAME = 'ab_detourTemplateId_idx');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD INDEX `ab_labourTypeId_idx` (`labourTypeId`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND INDEX_NAME = 'ab_labourTypeId_idx');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `assignment_blocks` ADD INDEX `ab_materialId_idx` (`materialId`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignment_blocks' AND INDEX_NAME = 'ab_materialId_idx');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `customers` ADD INDEX `idx_createdAt` (`createdAt`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customers' AND INDEX_NAME = 'idx_createdAt');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `customers` ADD INDEX `idx_status` (`status`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customers' AND INDEX_NAME = 'idx_status');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD INDEX `dtl_detourBlockId_idx` (`detourBlockId`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND INDEX_NAME = 'dtl_detourBlockId_idx');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD INDEX `dtl_isInternal_idx` (`isInternal`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND INDEX_NAME = 'dtl_isInternal_idx');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD INDEX `dtl_labourTypeId_idx` (`labourTypeId`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND INDEX_NAME = 'dtl_labourTypeId_idx');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `daily_time_logs` ADD INDEX `dtl_materialId_idx` (`materialId`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs' AND INDEX_NAME = 'dtl_materialId_idx');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `operators` ADD INDEX `idx_createdAt` (`createdAt`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'operators' AND INDEX_NAME = 'idx_createdAt');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `operators` ADD INDEX `idx_status` (`status`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'operators' AND INDEX_NAME = 'idx_status');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD INDEX `tsl_detourBlockId_idx` (`detourBlockId`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND INDEX_NAME = 'tsl_detourBlockId_idx');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD INDEX `tsl_labourTypeId_idx` (`labourTypeId`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND INDEX_NAME = 'tsl_labourTypeId_idx');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `timesheet_lines` ADD INDEX `tsl_materialId_idx` (`materialId`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_lines' AND INDEX_NAME = 'tsl_materialId_idx');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `vehicles` ADD INDEX `idx_createdAt` (`createdAt`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'vehicles' AND INDEX_NAME = 'idx_createdAt');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `vehicles` ADD INDEX `idx_status` (`status`)', 'DO 0') FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'vehicles' AND INDEX_NAME = 'idx_status');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- column type changes made by the other migration scripts (alter_avatar_column.js, vehicle-documents-schema.js)

SET @s = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `users` MODIFY COLUMN `avatarUrl` TEXT DEFAULT NULL', 'DO 0') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'avatarUrl' AND DATA_TYPE = 'text');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;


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
  `ownersEnabled` tinyint(1) NOT NULL DEFAULT '0',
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

-- Seed the default labour document types (only when the table is empty), as apply-labour-person-mode.js does.
INSERT IGNORE INTO `labour_document_types` (`name`) VALUES ('Emirates ID'), ('VISA'), ('Passport'), ('Labour Card'), ('Workmen Compensation');

SET SQL_MODE = @OLD_SQL_MODE;
SET FOREIGN_KEY_CHECKS = 1;
