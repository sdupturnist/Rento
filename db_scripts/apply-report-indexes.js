/**
 * Idempotent migration: add the indexes the report / list queries filter and sort on.
 *
 *   invoices        (date, status)          invoices_date_status_idx
 *   daily_time_logs (date)                  dtl_date_idx
 *   assignments     (startDate, endDate)    assignments_dates_idx
 *   timesheets      (periodStart, periodEnd) timesheets_period_idx
 *
 * Why: the existing indexes on daily_time_logs all START with another column (assignmentId,
 * vehicleId, customerId ...) and invoices/assignments/timesheets have none on their date columns,
 * so date-range reports and the VAT/invoice reports scan whole tables as data grows.
 * Indexes only speed reads up; no row, column, constraint or query result changes. An index is
 * skipped when one with the same name OR the same leading column list already exists, so re-running
 * (or running on a database built from the updated db_scripts/rento_baseline.sql) does nothing.
 *
 * Usage:   node db_scripts/apply-report-indexes.js            (apply)
 *          node db_scripts/apply-report-indexes.js --dry-run  (report only, writes nothing)
 * DB settings come from ../.env (DB_HOST/DB_USER/DB_PASSWORD/DB_NAME/DB_PORT); the same
 * variables in the process environment take precedence.
 */
const mysql = require("mysql2/promise");
const fs = require("fs");
const path = require("path");

const INDEXES = [
    { table: "invoices", name: "invoices_date_status_idx", columns: ["date", "status"] },
    { table: "daily_time_logs", name: "dtl_date_idx", columns: ["date"] },
    { table: "assignments", name: "assignments_dates_idx", columns: ["startDate", "endDate"] },
    { table: "timesheets", name: "timesheets_period_idx", columns: ["periodStart", "periodEnd"] },
];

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

/** Group SHOW INDEX rows into { indexName: [col1, col2, ...] } ordered by Seq_in_index. */
function groupIndexes(rows) {
    const out = {};
    for (const r of rows) (out[r.Key_name] ||= []).push([r.Seq_in_index, r.Column_name]);
    for (const k of Object.keys(out)) out[k] = out[k].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    return out;
}

async function main() {
    const dryRun = process.argv.includes("--dry-run");
    const cfg = loadEnv();
    console.log(`Connecting to "${cfg.database}" at ${cfg.host}:${cfg.port}...${dryRun ? " (DRY RUN)" : ""}`);
    const conn = await mysql.createConnection(cfg);
    try {
        for (const { table, name, columns } of INDEXES) {
            const [tbl] = await conn.query("SHOW TABLES LIKE ?", [table]);
            if (tbl.length === 0) { console.log(`  - ${table}: table missing, skipped`); continue; }
            const [cols] = await conn.query(`SHOW COLUMNS FROM \`${table}\``);
            const have = new Set(cols.map((c) => c.Field));
            const missing = columns.filter((c) => !have.has(c));
            if (missing.length) { console.log(`  - ${table}: column(s) ${missing.join(", ")} missing, skipped`); continue; }

            const [rows] = await conn.query(`SHOW INDEX FROM \`${table}\``);
            const idx = groupIndexes(rows);
            const sameName = idx[name];
            const sameCols = Object.entries(idx).find(([, c]) => c.length >= columns.length && columns.every((col, i) => c[i] === col));
            if (sameName || sameCols) {
                console.log(`  = ${table}: ${sameName ? name : sameCols[0]} already covers (${columns.join(", ")})`);
                continue;
            }
            if (dryRun) { console.log(`  (dry-run) would add ${name} on ${table}(${columns.join(", ")})`); continue; }
            await conn.query(`ALTER TABLE \`${table}\` ADD INDEX \`${name}\` (${columns.map((c) => `\`${c}\``).join(", ")})`);
            console.log(`  + ${name} on ${table}(${columns.join(", ")})`);
        }
        console.log("Done.");
    } finally {
        await conn.end();
    }
}

main().catch((e) => { console.error("Migration failed:", e.message); process.exit(1); });
