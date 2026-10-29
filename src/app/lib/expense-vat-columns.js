import { dbTenant } from "@/app/lib/db";

// Category tree + VAT / supplier columns on expenses and maintenances. Added lazily so saving keeps working on a
// database the 3.15 SQL has not reached yet (the SQL file does all of this up front, with the backfill).
async function addMissing(table, columns, afterAdd) {
    const [rows] = await dbTenant(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
        [table]
    );
    const existing = new Set((rows || []).map((r) => r.COLUMN_NAME));
    let added = false;
    for (const [name, ddl] of columns) {
        if (existing.has(name)) continue;
        await dbTenant(`ALTER TABLE \`${table}\` ADD COLUMN \`${name}\` ${ddl}`);
        added = true;
    }
    if (added && afterAdd) await afterAdd();
}

const VAT_COLUMNS = [
    ["supplierId", "INT NULL DEFAULT NULL"],
    ["supplierName", "VARCHAR(191) NULL DEFAULT NULL"],
    ["supplierTrn", "VARCHAR(64) NULL DEFAULT NULL"],
    ["vatApplicable", "TINYINT(1) NOT NULL DEFAULT 0"],
    ["vatPercentage", "DECIMAL(5,2) NOT NULL DEFAULT 0"],
    ["vatAmount", "DECIMAL(12,2) NOT NULL DEFAULT 0"],
    ["totalAmount", "DECIMAL(12,2) NOT NULL DEFAULT 0"],
];

async function ensureExpenseVatColumnsOnce() {
    await addMissing("expense_types", [
        ["parentId", "INT NULL DEFAULT NULL"],
        ["vatDefault", "TINYINT(1) NOT NULL DEFAULT 0"],
    ]);
    // Existing rows had no VAT, so their gross total is their amount.
    await addMissing("expenses", VAT_COLUMNS, () => dbTenant("UPDATE `expenses` SET totalAmount = amount WHERE totalAmount = 0"));
    await addMissing("maintenances", VAT_COLUMNS, () => dbTenant("UPDATE `maintenances` SET totalAmount = COALESCE(amount, 0) WHERE totalAmount = 0"));
}

// Runs at most once per process; a failure is logged and retried on the next call.
let ensurePromise = null;
export function ensureExpenseVatColumns() {
    if (!ensurePromise) {
        ensurePromise = ensureExpenseVatColumnsOnce().catch((err) => {
            ensurePromise = null;
            console.error("[expense-vat-columns] lazy column ensure failed:", err?.message || err);
        });
    }
    return ensurePromise;
}
