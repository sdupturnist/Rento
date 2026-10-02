/**
 * Idempotent migration: store the rent-type UNIT next to every VEHICLE rate snapshot.
 *
 *   daily_time_logs.rentTypeSnapshot  VARCHAR(10) NULL   (HOURLY | DAILY | MONTHLY)
 *   timesheet_lines.rentTypeSnapshot  VARCHAR(10) NULL
 *
 * Why: rateSnapshot is a bare number. Invoices/timesheets/reports used to convert it with the
 * vehicle's CURRENT baseRentType, so flipping a vehicle DAILY 800 -> HOURLY 100 re-priced every
 * old log as 800/hour. The app now writes the unit with the rate and prefers it when reading.
 *
 * BACKFILL: rows that already exist (rentTypeSnapshot IS NULL and rateSnapshot IS NOT NULL, VEHICLE
 * rows only) get the vehicle's CURRENT baseRentType. That is exactly how they were billed before
 * this release, so today's totals do not move. It cannot recover history: a vehicle whose rent
 * type was already changed before you run this script gets the new type stamped on its old rows.
 * Run it as soon as possible after deploying, before anyone edits a vehicle's rent type.
 *
 * Usage:   node scripts/apply-rent-type-snapshot.js            (apply)
 *          node scripts/apply-rent-type-snapshot.js --dry-run  (report only, writes nothing)
 * DB settings come from ../.env (DB_HOST/DB_USER/DB_PASSWORD/DB_NAME/DB_PORT); the same
 * variables in the process environment take precedence. Safe to re-run: columns are added only
 * if missing and the backfill only touches rows that are still NULL.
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

async function main() {
    const dryRun = process.argv.includes("--dry-run");
    const cfg = loadEnv();
    console.log(`Connecting to "${cfg.database}" at ${cfg.host}:${cfg.port}...${dryRun ? " (DRY RUN)" : ""}`);
    const conn = await mysql.createConnection(cfg);

    const hasColumn = async (table, column) => {
        const [r] = await conn.query(`SHOW COLUMNS FROM \`${table}\` LIKE ?`, [column]);
        return r.length > 0;
    };
    const addColumn = async (table, column, ddl) => {
        if (await hasColumn(table, column)) {
            console.log(`  = ${table}.${column} exists`);
            return;
        }
        if (dryRun) {
            console.log(`  (dry-run) would add ${table}.${column}`);
            return;
        }
        await conn.execute(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${ddl}`);
        console.log(`  + ${table}.${column}`);
    };

    try {
        console.log("columns:");
        await addColumn("daily_time_logs", "rentTypeSnapshot", "VARCHAR(10) NULL");
        await addColumn("timesheet_lines", "rentTypeSnapshot", "VARCHAR(10) NULL");

        console.log("backfill (current vehicle baseRentType, only where rentTypeSnapshot IS NULL and rateSnapshot IS NOT NULL):");
        for (const table of ["daily_time_logs", "timesheet_lines"]) {
            if (!(await hasColumn(table, "rentTypeSnapshot"))) {
                console.log(`  - ${table}: column not present (dry-run), skipped`);
                continue;
            }
            const where = `t.rentTypeSnapshot IS NULL AND t.rateSnapshot IS NOT NULL
                AND (t.blockType = 'VEHICLE' OR t.blockType IS NULL)
                AND v.baseRentType IN ('HOURLY','DAILY','MONTHLY')`;
            if (dryRun) {
                const [[c]] = await conn.query(
                    `SELECT COUNT(*) AS n FROM \`${table}\` t JOIN \`vehicles\` v ON v.id = t.vehicleId WHERE ${where}`
                );
                console.log(`  ~ ${table}: ${c.n} row(s) would be backfilled`);
                continue;
            }
            // Deliberately does NOT bump updatedAt — this is a data stamp, not a user edit, and the
            // timesheet "outdated" check compares daily_time_logs.updatedAt with the timesheet's
            // generatedAt. (Assigning updatedAt to itself also defeats any ON UPDATE default.)
            const keepUpdatedAt = (await hasColumn(table, "updatedAt")) ? ", t.updatedAt = t.updatedAt" : "";
            const [res] = await conn.query(
                `UPDATE \`${table}\` t JOIN \`vehicles\` v ON v.id = t.vehicleId
                 SET t.rentTypeSnapshot = v.baseRentType${keepUpdatedAt}
                 WHERE ${where}`
            );
            console.log(`  ~ ${table}: ${res.affectedRows} row(s) backfilled`);
        }
        console.log("Done.");
    } finally {
        await conn.end();
    }
}

main().catch((err) => {
    console.error("Migration failed:", err);
    process.exit(1);
});
