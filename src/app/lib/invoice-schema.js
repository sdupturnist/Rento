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
           AND COLUMN_NAME IN ('blockType', 'vehicleId', 'detourBlockId', 'billedHours', 'labourMode')`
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
    // Snapshot of the labour row's mode (QUANTITY/PERSON) for LABOUR items — the total formula
    // branches on this, so it must survive the labour row being deleted/changed later.
    if (!existingItemColumns.has("labourMode")) {
        await pool.query("ALTER TABLE `invoice_items` ADD COLUMN `labourMode` VARCHAR(10) NULL DEFAULT NULL");
    }
}

// Multi-timesheet invoices: `invoices.timesheetId` stays as the single-column FK it always was
// (kept as the "primary"/first timesheet for backward compatibility with every existing reader
// of invoice.timesheetId / invoice.timesheet.timesheetCode), and every invoice — single or
// multi-timesheet — now ALSO gets one row per linked timesheet here. This is additive: nothing
// reads this table unless it explicitly asks to, so single-timesheet invoices created by old
// code paths are unaffected.
export async function ensureInvoiceTimesheetsTable() {
    const pool = getTenantPool();
    await pool.query(`
        CREATE TABLE IF NOT EXISTS \`invoice_timesheets\` (
            \`id\` INT NOT NULL AUTO_INCREMENT,
            \`invoiceId\` INT NOT NULL,
            \`timesheetId\` INT NOT NULL,
            \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
            PRIMARY KEY (\`id\`),
            UNIQUE KEY \`invoice_timesheets_timesheetId_key\` (\`timesheetId\`),
            KEY \`invoice_timesheets_invoiceId_idx\` (\`invoiceId\`),
            CONSTRAINT \`invoice_timesheets_invoiceId_fkey\` FOREIGN KEY (\`invoiceId\`) REFERENCES \`invoices\` (\`id\`) ON DELETE CASCADE ON UPDATE CASCADE,
            CONSTRAINT \`invoice_timesheets_timesheetId_fkey\` FOREIGN KEY (\`timesheetId\`) REFERENCES \`timesheets\` (\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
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
