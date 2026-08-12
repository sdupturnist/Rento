import { getTenantPool } from "@/app/lib/db";

// Kept even though this instance is standalone (getSubdomain() always resolves to
// "standalone" and getTenantPool() ignores the argument) — this is the exact seam
// invoice-schema.js uses (ensureInvoiceColumns(request)), and matching it means a
// multi-tenant port needs no signature change here. See QUOTE_MODULE_CHANGES.md.
function getTenantSubdomain(request) {
    return request?.headers?.get("x-subdomain") || "admin";
}

/**
 * Creates the three Quote tables if they don't exist yet, then guard-ALTERs in
 * any columns added by a later version of this file (the repo's standard lazy
 * migration pattern — see invoice-schema.js / assignment-block-columns.js).
 * Safe to call on every request; all statements are idempotent.
 */
export async function ensureQuoteSchema(request) {
    const subdomain = getTenantSubdomain(request);
    const pool = getTenantPool(subdomain);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS \`quotes\` (
            \`id\` int NOT NULL AUTO_INCREMENT,
            \`quoteNumber\` varchar(191) NOT NULL,
            \`revision\` int NOT NULL DEFAULT 1,
            \`parentQuoteId\` int DEFAULT NULL,
            \`isCurrent\` tinyint(1) NOT NULL DEFAULT 1,
            \`date\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
            \`validUntil\` date DEFAULT NULL,
            \`status\` enum('DRAFT','EXPORTED','SENT','ACCEPTED','REJECTED','SUPERSEDED') NOT NULL DEFAULT 'DRAFT',
            \`customerId\` int NOT NULL,
            \`projectId\` int DEFAULT NULL,
            \`reference\` varchar(191) DEFAULT NULL,
            \`subject\` varchar(255) DEFAULT NULL,
            \`notes\` text,
            \`terms\` text,
            \`fullDayHoursSnapshot\` double NOT NULL DEFAULT 8,
            \`discountType\` enum('PERCENT','AMOUNT') DEFAULT NULL,
            \`discountValue\` decimal(12,2) NOT NULL DEFAULT 0.00,
            \`discountAmount\` decimal(12,2) NOT NULL DEFAULT 0.00,
            \`subtotal\` decimal(12,2) NOT NULL DEFAULT 0.00,
            \`vatEnabled\` tinyint(1) NOT NULL DEFAULT 0,
            \`vatTotal\` decimal(12,2) NOT NULL DEFAULT 0.00,
            \`grandTotal\` decimal(12,2) NOT NULL DEFAULT 0.00,
            \`showOperatorInPdf\` tinyint(1) NOT NULL DEFAULT 0,
            \`groupDetourInPdf\` tinyint(1) NOT NULL DEFAULT 0,
            \`showInDaysInPdf\` tinyint(1) NOT NULL DEFAULT 0,
            \`showNarrationInPdf\` tinyint(1) NOT NULL DEFAULT 1,
            \`exportedAt\` datetime DEFAULT NULL,
            \`sentAt\` datetime DEFAULT NULL,
            \`acceptedAt\` datetime DEFAULT NULL,
            \`rejectedAt\` datetime DEFAULT NULL,
            \`createdAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
            \`updatedAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
            PRIMARY KEY (\`id\`),
            UNIQUE KEY \`Quote_quoteNumber_revision_key\` (\`quoteNumber\`, \`revision\`),
            KEY \`Quote_customerId_fkey\` (\`customerId\`),
            KEY \`Quote_projectId_fkey\` (\`projectId\`),
            KEY \`Quote_parentQuoteId_fkey\` (\`parentQuoteId\`),
            CONSTRAINT \`Quote_customerId_fkey\` FOREIGN KEY (\`customerId\`) REFERENCES \`customers\` (\`id\`) ON DELETE RESTRICT ON UPDATE CASCADE,
            CONSTRAINT \`Quote_projectId_fkey\` FOREIGN KEY (\`projectId\`) REFERENCES \`projects\` (\`id\`) ON DELETE RESTRICT ON UPDATE CASCADE,
            CONSTRAINT \`Quote_parentQuoteId_fkey\` FOREIGN KEY (\`parentQuoteId\`) REFERENCES \`quotes\` (\`id\`) ON DELETE SET NULL ON UPDATE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // parentItemId is deliberately NOT a foreign key — see QUOTE_MODULE_CHANGES.md.
    // quote_items already cascades on quoteId; a second cascade path self-referencing
    // this table is the shape MySQL rejects/mishandles, and invoice_items.detourBlockId
    // (the closest precedent) isn't self-referential either. PUT deletes every row for
    // a quote in one statement before reinserting, so no orphan cleanup is needed.
    //
    // vehicleId vs vehicleModelId: a VEHICLE quote line is priced by brand+model
    // (vehicleModelId), NOT a specific serialized unit — per-unit rates vary too
    // widely within the same model to auto-fill a rate safely (see the resource-rate
    // route's doc comment), so the rate is entered manually and vehicleId is never
    // populated by the Quote UI. The column is kept (nullable, unused today) rather
    // than removed, in case a future "quote against an exact unit" mode wants it.
    // The same reasoning applies to operatorId on an OPERATOR-type or withOperator
    // line: the Quote UI never picks a specific operator, only enters a rate.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS \`quote_items\` (
            \`id\` int NOT NULL AUTO_INCREMENT,
            \`quoteId\` int NOT NULL,
            \`sortOrder\` int NOT NULL DEFAULT 0,
            \`resourceType\` enum('VEHICLE','OPERATOR','MATERIAL','LABOUR','DETOUR') NOT NULL,
            \`vehicleId\` int DEFAULT NULL,
            \`vehicleModelId\` int DEFAULT NULL,
            \`operatorId\` int DEFAULT NULL,
            \`materialId\` int DEFAULT NULL,
            \`labourTypeId\` int DEFAULT NULL,
            \`detourTemplateId\` int DEFAULT NULL,
            \`parentItemId\` int DEFAULT NULL,
            \`description\` varchar(255) NOT NULL,
            \`narration\` text,
            \`unit\` enum('HOUR','DAY') NOT NULL DEFAULT 'DAY',
            \`quantity\` decimal(10,2) NOT NULL DEFAULT 1.00,
            \`unitPrice\` decimal(10,2) NOT NULL DEFAULT 0.00,
            \`withOperator\` tinyint(1) NOT NULL DEFAULT 0,
            \`operatorRate\` decimal(10,2) NOT NULL DEFAULT 0.00,
            \`operatorAmount\` decimal(12,2) NOT NULL DEFAULT 0.00,
            \`discountType\` enum('PERCENT','AMOUNT') DEFAULT NULL,
            \`discountValue\` decimal(12,2) NOT NULL DEFAULT 0.00,
            \`discountAmount\` decimal(12,2) NOT NULL DEFAULT 0.00,
            \`lineNet\` decimal(12,2) NOT NULL DEFAULT 0.00,
            \`vatPercentage\` double NOT NULL DEFAULT 0,
            \`vatAmount\` decimal(12,2) NOT NULL DEFAULT 0.00,
            \`lineTotal\` decimal(12,2) NOT NULL DEFAULT 0.00,
            PRIMARY KEY (\`id\`),
            KEY \`QuoteItem_quoteId_fkey\` (\`quoteId\`),
            KEY \`QuoteItem_vehicleId_fkey\` (\`vehicleId\`),
            KEY \`QuoteItem_vehicleModelId_fkey\` (\`vehicleModelId\`),
            KEY \`QuoteItem_operatorId_fkey\` (\`operatorId\`),
            KEY \`QuoteItem_materialId_fkey\` (\`materialId\`),
            KEY \`QuoteItem_labourTypeId_fkey\` (\`labourTypeId\`),
            KEY \`QuoteItem_detourTemplateId_fkey\` (\`detourTemplateId\`),
            CONSTRAINT \`QuoteItem_quoteId_fkey\` FOREIGN KEY (\`quoteId\`) REFERENCES \`quotes\` (\`id\`) ON DELETE CASCADE ON UPDATE CASCADE,
            CONSTRAINT \`QuoteItem_vehicleId_fkey\` FOREIGN KEY (\`vehicleId\`) REFERENCES \`vehicles\` (\`id\`) ON DELETE SET NULL ON UPDATE CASCADE,
            CONSTRAINT \`QuoteItem_vehicleModelId_fkey\` FOREIGN KEY (\`vehicleModelId\`) REFERENCES \`vehicle_models\` (\`id\`) ON DELETE SET NULL ON UPDATE CASCADE,
            CONSTRAINT \`QuoteItem_operatorId_fkey\` FOREIGN KEY (\`operatorId\`) REFERENCES \`operators\` (\`id\`) ON DELETE SET NULL ON UPDATE CASCADE,
            CONSTRAINT \`QuoteItem_materialId_fkey\` FOREIGN KEY (\`materialId\`) REFERENCES \`materials\` (\`id\`) ON DELETE SET NULL ON UPDATE CASCADE,
            CONSTRAINT \`QuoteItem_labourTypeId_fkey\` FOREIGN KEY (\`labourTypeId\`) REFERENCES \`labours\` (\`id\`) ON DELETE SET NULL ON UPDATE CASCADE,
            CONSTRAINT \`QuoteItem_detourTemplateId_fkey\` FOREIGN KEY (\`detourTemplateId\`) REFERENCES \`detour_service_templates\` (\`id\`) ON DELETE SET NULL ON UPDATE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS \`quote_settings\` (
            \`id\` int NOT NULL AUTO_INCREMENT,
            \`codePrefix\` varchar(191) NOT NULL DEFAULT 'QUO',
            \`startingNumber\` int NOT NULL DEFAULT 1,
            \`numberPadding\` int NOT NULL DEFAULT 5,
            \`defaultValidityDays\` int NOT NULL DEFAULT 30,
            \`defaultTerms\` text,
            \`defaultShowOperatorInPdf\` tinyint(1) NOT NULL DEFAULT 0,
            \`defaultGroupDetourInPdf\` tinyint(1) NOT NULL DEFAULT 0,
            \`defaultShowInDaysInPdf\` tinyint(1) NOT NULL DEFAULT 0,
            \`defaultShowNarrationInPdf\` tinyint(1) NOT NULL DEFAULT 1,
            \`updatedAt\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
            PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // vehicleModelId was added after quote_items' initial CREATE TABLE shipped (quotes
    // are priced by brand+model, not a specific unit — see the comment above), so
    // installs that already created the table need it guard-ALTERed in, matching
    // ensureInvoiceColumns()'s column-then-constraint pattern for a nullable FK.
    const [modelColRows] = await pool.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'quote_items' AND COLUMN_NAME = 'vehicleModelId'`
    );
    if (!modelColRows || modelColRows.length === 0) {
        await pool.query("ALTER TABLE `quote_items` ADD COLUMN `vehicleModelId` INT DEFAULT NULL");
        await pool.query("ALTER TABLE `quote_items` ADD CONSTRAINT `QuoteItem_vehicleModelId_fkey` FOREIGN KEY (`vehicleModelId`) REFERENCES `vehicle_models` (`id`) ON DELETE SET NULL ON UPDATE CASCADE");
    }

    // EXPORTED was added to the status enum after quotes' initial CREATE TABLE shipped
    // (a DRAFT quote flips to EXPORTED the first time its PDF is downloaded — see
    // QuoteActions.jsx's handleDownload — but Accepted/Rejected/Sent/Superseded always
    // take priority, since a decision or a real send is stronger signal than "someone
    // downloaded a copy"). Widening an existing ENUM needs a MODIFY COLUMN, which the
    // generic ensureColumns() ADD-COLUMN-only helper below can't express, so it's
    // handled explicitly here. Checking COLUMN_TYPE (which for an enum column IS the
    // full `enum('DRAFT','SENT',...)` definition string) is the only reliable
    // information-schema signal that a given enum value is already present.
    const [statusColRows] = await pool.query(
        `SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'quotes' AND COLUMN_NAME = 'status'`
    );
    if (!(statusColRows?.[0]?.COLUMN_TYPE || "").includes("'EXPORTED'")) {
        await pool.query("ALTER TABLE `quotes` MODIFY COLUMN `status` enum('DRAFT','EXPORTED','SENT','ACCEPTED','REJECTED','SUPERSEDED') NOT NULL DEFAULT 'DRAFT'");
    }

    // Guarded-ALTER loop for any columns added to this file after initial release —
    // matches ensureInvoiceColumns()'s shape so future changes only ever add rows here.
    await ensureColumns(pool, "quotes", { exportedAt: "datetime DEFAULT NULL" });
    await ensureColumns(pool, "quote_items", {});
    await ensureColumns(pool, "quote_settings", {});
}

async function ensureColumns(pool, tableName, columnDefs) {
    const names = Object.keys(columnDefs);
    if (names.length === 0) return;

    const [rows] = await pool.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME IN (${names.map(() => "?").join(",")})`,
        [tableName, ...names]
    );
    const existing = new Set((rows || []).map((r) => r.COLUMN_NAME));
    for (const name of names) {
        if (!existing.has(name)) {
            await pool.query(`ALTER TABLE \`${tableName}\` ADD COLUMN \`${name}\` ${columnDefs[name]}`);
        }
    }
}
