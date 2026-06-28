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
           AND COLUMN_NAME IN ('terms')`
    );

    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("terms")) {
        await pool.query("ALTER TABLE `invoices` ADD COLUMN `terms` TEXT NULL");
    }
}
