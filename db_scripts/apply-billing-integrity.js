/**
 * Idempotent migration (v3.13.0): billing-integrity columns.
 *
 *  - company_settings.monthlyRateBasis       VARCHAR(20) NOT NULL DEFAULT 'FIXED_30'
 *  - timesheets.fullDayHoursSnapshot         DOUBLE NULL        (billing basis frozen at generation)
 *  - timesheets.monthlyRateBasisSnapshot     VARCHAR(20) NULL
 *  - timesheet_lines.bundleBillingSnapshot   TINYINT(1) NULL    (Bundle Package pricing frozen at generation)
 *  - timesheet_lines.bundlePriceSnapshot     DECIMAL(12,4) NULL
 *  - invoice_items.quantity / unitPrice      DECIMAL(10,2) -> DECIMAL(14,4)  (total stays 2dp)
 *
 * Every new column is nullable / defaulted, existing numbers are unchanged (FIXED_30 = the old rate / 30
 * rule; NULL snapshots fall back to the live setting exactly as before). Widening DECIMAL(10,2) to
 * DECIMAL(14,4) keeps every stored value. Re-running does nothing.
 *
 * Usage:   node db_scripts/apply-billing-integrity.js            (apply)
 *          node db_scripts/apply-billing-integrity.js --dry-run  (report only, writes nothing)
 * DB settings come from ../.env (DB_HOST/DB_USER/DB_PASSWORD/DB_NAME/DB_PORT); process env wins.
 */
const mysql = require("mysql2/promise");
const fs = require("fs");
const path = require("path");

function loadEnv() {
    const cfg = { host: "localhost", user: "root", password: "", database: "rento", port: 3306 };
    const envPath = path.join(__dirname, "..", ".env");
    if (fs.existsSync(envPath)) {
        fs.readFileSync(envPath, "utf8").split("\n").forEach((line) => {
            const parts = line.split("=");
            if (parts.length < 2) return;
            const key = parts[0].trim();
            const value = parts.slice(1).join("=").trim().replace(/^["']|["']$/g, "");
            if (key === "DB_HOST") cfg.host = value;
            if (key === "DB_USER") cfg.user = value;
            if (key === "DB_PASSWORD") cfg.password = value;
            if (key === "DB_NAME") cfg.database = value;
            if (key === "DB_PORT") cfg.port = parseInt(value, 10);
        });
    }
    if (process.env.DB_HOST) cfg.host = process.env.DB_HOST;
    if (process.env.DB_USER) cfg.user = process.env.DB_USER;
    if (process.env.DB_PASSWORD !== undefined) cfg.password = process.env.DB_PASSWORD;
    if (process.env.DB_NAME) cfg.database = process.env.DB_NAME;
    if (process.env.DB_PORT) cfg.port = parseInt(process.env.DB_PORT, 10);
    return cfg;
}

const ADD_COLUMNS = [
    ["company_settings", "monthlyRateBasis", "VARCHAR(20) NOT NULL DEFAULT 'FIXED_30'"],
    ["timesheets", "fullDayHoursSnapshot", "DOUBLE NULL"],
    ["timesheets", "monthlyRateBasisSnapshot", "VARCHAR(20) NULL"],
    ["timesheet_lines", "bundleBillingSnapshot", "TINYINT(1) NULL"],
    ["timesheet_lines", "bundlePriceSnapshot", "DECIMAL(12,4) NULL"],
];
// [table, column, wanted COLUMN_TYPE, full definition]
const WIDEN_COLUMNS = [
    ["invoice_items", "quantity", "decimal(14,4)", "DECIMAL(14,4) NOT NULL DEFAULT 1.0000"],
    ["invoice_items", "unitPrice", "decimal(14,4)", "DECIMAL(14,4) NOT NULL DEFAULT 0.0000"],
];

async function main() {
    const dryRun = process.argv.includes("--dry-run");
    const cfg = loadEnv();
    console.log(`Connecting to "${cfg.database}" at ${cfg.host}:${cfg.port}...${dryRun ? " (DRY RUN)" : ""}`);
    const conn = await mysql.createConnection(cfg);
    try {
        const colInfo = async (table, column) => {
            const [rows] = await conn.query(
                "SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
                [table, column]
            );
            return rows[0] || null;
        };
        const tableExists = async (table) => (await conn.query("SHOW TABLES LIKE ?", [table]))[0].length > 0;

        for (const [table, column, def] of ADD_COLUMNS) {
            if (!(await tableExists(table))) { console.log(`  - ${table}: table missing, skipped`); continue; }
            if (await colInfo(table, column)) { console.log(`  = ${table}.${column} already present`); continue; }
            if (dryRun) { console.log(`  (dry-run) would add ${table}.${column} ${def}`); continue; }
            await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${def}`);
            console.log(`  + ${table}.${column}`);
        }

        for (const [table, column, wanted, def] of WIDEN_COLUMNS) {
            if (!(await tableExists(table))) { console.log(`  - ${table}: table missing, skipped`); continue; }
            const info = await colInfo(table, column);
            if (!info) { console.log(`  - ${table}.${column} missing, skipped`); continue; }
            if (String(info.COLUMN_TYPE).toLowerCase() === wanted) { console.log(`  = ${table}.${column} already ${wanted}`); continue; }
            if (dryRun) { console.log(`  (dry-run) would change ${table}.${column} ${info.COLUMN_TYPE} -> ${wanted}`); continue; }
            await conn.query(`ALTER TABLE \`${table}\` MODIFY COLUMN \`${column}\` ${def}`);
            console.log(`  ~ ${table}.${column} ${info.COLUMN_TYPE} -> ${wanted}`);
        }
        console.log("Done.");
    } finally {
        await conn.end();
    }
}

main().catch((e) => { console.error("Migration failed:", e.message); process.exit(1); });
