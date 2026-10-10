/**
 * Idempotent migration (v3.11.0): let one customer + project + period have several timesheets
 * (typically one per assignment).
 *
 * The baseline schema had UNIQUE (customerId, projectId, periodStart, periodEnd) on `timesheets`,
 * so a second timesheet for the same customer/project/exact dates failed even when it covered
 * different assignments. The app already stops the SAME assignment being billed twice (overlap
 * check in api/timesheets/generate, via timesheet_assignments), so the unique key is replaced by a
 * plain index on the same columns. It is dropped and re-added in ONE ALTER because the
 * customerId foreign key needs an index that starts with customerId at every moment.
 * No row changes. Re-running does nothing.
 *
 * Usage:   node db_scripts/apply-timesheet-period-key.js            (apply)
 *          node db_scripts/apply-timesheet-period-key.js --dry-run  (report only, writes nothing)
 * DB settings come from ../.env (DB_HOST/DB_USER/DB_PASSWORD/DB_NAME/DB_PORT); the same
 * variables in the process environment take precedence.
 */
const mysql = require("mysql2/promise");
const fs = require("fs");
const path = require("path");

const TABLE = "timesheets";
const OLD_UNIQUE = "Timesheet_customerId_projectId_periodStart_periodEnd_key";
const NEW_INDEX = "Timesheet_customerId_projectId_periodStart_periodEnd_idx";
const COLUMNS = ["customerId", "projectId", "periodStart", "periodEnd"];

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

async function main() {
    const dryRun = process.argv.includes("--dry-run");
    const cfg = loadEnv();
    console.log(`Connecting to "${cfg.database}" at ${cfg.host}:${cfg.port}...${dryRun ? " (DRY RUN)" : ""}`);
    const conn = await mysql.createConnection(cfg);
    try {
        const [tbl] = await conn.query("SHOW TABLES LIKE ?", [TABLE]);
        if (tbl.length === 0) { console.log(`  - ${TABLE}: table missing, nothing to do`); return; }

        const [rows] = await conn.query(`SHOW INDEX FROM \`${TABLE}\``);
        const uniqueSet = (cols) => rows.filter((r) => Number(r.Non_unique) === 0)
            .reduce((m, r) => { (m[r.Key_name] ||= []).push([r.Seq_in_index, r.Column_name]); return m; }, {});
        // Any UNIQUE index on exactly these columns (whatever its name) is the one to replace.
        const uniques = Object.entries(uniqueSet())
            .map(([name, cols]) => [name, cols.sort((a, b) => a[0] - b[0]).map((c) => c[1])])
            .filter(([, cols]) => cols.length === COLUMNS.length && COLUMNS.every((c, i) => cols[i] === c));
        const hasNew = rows.some((r) => r.Key_name === NEW_INDEX);

        if (uniques.length === 0) {
            if (hasNew) console.log(`  = ${TABLE}: already migrated (${NEW_INDEX} present, no unique key)`);
            else if (dryRun) console.log(`  (dry-run) would add ${NEW_INDEX} on ${TABLE}(${COLUMNS.join(", ")})`);
            else {
                await conn.query(`ALTER TABLE \`${TABLE}\` ADD INDEX \`${NEW_INDEX}\` (${COLUMNS.map((c) => `\`${c}\``).join(", ")})`);
                console.log(`  + ${NEW_INDEX} on ${TABLE}(${COLUMNS.join(", ")})`);
            }
            console.log("Done.");
            return;
        }

        for (const [name] of uniques) {
            if (dryRun) { console.log(`  (dry-run) would replace UNIQUE ${name} with plain index ${NEW_INDEX}`); continue; }
            const add = hasNew ? "" : `, ADD INDEX \`${NEW_INDEX}\` (${COLUMNS.map((c) => `\`${c}\``).join(", ")})`;
            await conn.query(`ALTER TABLE \`${TABLE}\` DROP INDEX \`${name}\`${add}`);
            console.log(`  ~ ${TABLE}: dropped UNIQUE ${name}, now ${NEW_INDEX} (non-unique)`);
        }
        console.log("Done.");
    } finally {
        await conn.end();
    }
}

main().catch((e) => { console.error("Migration failed:", e.message); process.exit(1); });
