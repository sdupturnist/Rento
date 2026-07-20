import { getTenantPool } from "@/app/lib/db";

function getTenantSubdomain(request) {
    return request?.headers?.get("x-subdomain") || "admin";
}

export async function ensureCustomerColumns(request) {
    const subdomain = getTenantSubdomain(request);
    const pool = getTenantPool(subdomain);

    const [rows] = await pool.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'customers'
           AND COLUMN_NAME IN ('trn')`
    );

    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("trn")) {
        await pool.query("ALTER TABLE `customers` ADD COLUMN `trn` VARCHAR(255) NULL");
    }
}
