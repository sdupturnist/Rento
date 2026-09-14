import { getTenantPool } from "@/app/lib/db";

function getTenantSubdomain(request) {
    return request?.headers?.get("x-subdomain") || "admin";
}

export async function ensureInvoiceColumns(request) {
    const subdomain = getTenantSubdomain(request);
    const pool = getTenantPool(subdomain);

    const [rows] = await pool.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'invoices'
           AND COLUMN_NAME IN ('terms', 'showOperatorInPdf', 'groupDetourInPdf', 'sentAt')`
    );

    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("terms")) {
        await pool.query("ALTER TABLE `invoices` ADD COLUMN `terms` TEXT NULL");
    }
    if (!existingColumns.has("showOperatorInPdf")) {
        await pool.query("ALTER TABLE `invoices` ADD COLUMN `showOperatorInPdf` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!existingColumns.has("groupDetourInPdf")) {
        await pool.query("ALTER TABLE `invoices` ADD COLUMN `groupDetourInPdf` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!existingColumns.has("sentAt")) {
        await pool.query("ALTER TABLE `invoices` ADD COLUMN `sentAt` DATETIME NULL DEFAULT NULL");
    }

    const [itemRows] = await pool.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'invoice_items'
           AND COLUMN_NAME IN ('blockType', 'vehicleId', 'detourBlockId', 'billedHours')`
    );
    const existingItemColumns = new Set((itemRows || []).map((row) => row.COLUMN_NAME));

    if (!existingItemColumns.has("blockType")) {
        await pool.query("ALTER TABLE `invoice_items` ADD COLUMN `blockType` VARCHAR(20) NULL DEFAULT NULL");
    }
    if (!existingItemColumns.has("vehicleId")) {
        await pool.query("ALTER TABLE `invoice_items` ADD COLUMN `vehicleId` INT NULL DEFAULT NULL");
        await pool.query("ALTER TABLE `invoice_items` ADD CONSTRAINT `InvoiceItem_vehicleId_fkey` FOREIGN KEY (`vehicleId`) REFERENCES `vehicles` (`id`) ON DELETE SET NULL ON UPDATE CASCADE");
    }
    if (!existingItemColumns.has("detourBlockId")) {
        await pool.query("ALTER TABLE `invoice_items` ADD COLUMN `detourBlockId` INT NULL DEFAULT NULL");
        await pool.query("ALTER TABLE `invoice_items` ADD CONSTRAINT `InvoiceItem_detourBlockId_fkey` FOREIGN KEY (`detourBlockId`) REFERENCES `assignment_blocks` (`id`) ON DELETE SET NULL ON UPDATE CASCADE");
    }
    // VEHICLE-only, additive: the day-rate-floored hours actually billed for, alongside
    // regularHours/overtimeHours/holidayHours which stay the real worked hours. See
    // timesheet_lines.billedHours (timesheet-line-columns.js) for the source of this value.
    if (!existingItemColumns.has("billedHours")) {
        await pool.query("ALTER TABLE `invoice_items` ADD COLUMN `billedHours` DOUBLE NULL DEFAULT NULL");
    }
}

export async function ensureInvoiceSettingsColumns() {
    const pool = getTenantPool();

    const [rows] = await pool.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'invoice_settings'
           AND COLUMN_NAME IN ('defaultShowOperatorInPdf', 'defaultGroupDetourInPdf')`
    );
    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("defaultShowOperatorInPdf")) {
        await pool.query("ALTER TABLE `invoice_settings` ADD COLUMN `defaultShowOperatorInPdf` TINYINT(1) NOT NULL DEFAULT 0");
    }
    if (!existingColumns.has("defaultGroupDetourInPdf")) {
        await pool.query("ALTER TABLE `invoice_settings` ADD COLUMN `defaultGroupDetourInPdf` TINYINT(1) NOT NULL DEFAULT 0");
    }
}
