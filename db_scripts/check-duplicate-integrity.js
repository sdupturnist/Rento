/**
 * Duplicate-integrity report (+ optional unique indexes) for v3.8.3.
 *
 * DEFAULT = REPORT ONLY (writes nothing). It lists every row that would violate the rules the app
 * now enforces, so you can clean them up first:
 *   1. vehicles      - same plate after normalising case / spaces / Arabic digits ("K T C" == "KTC")
 *   2. operators     - same licence number after the same normalisation
 *   3. customers     - same company name (the existing UNIQUE(companyName) index makes exact dupes
 *                      impossible; this only reports normalised near-duplicates, informational)
 *   4. daily_time_logs - rows stamped with a time of day other than 00:00:00 (legacy noon rows) and
 *                      any (assignmentBlockId, DATE(date)) that has more than one log
 *   5. timesheets    - same customer/project/period more than once
 *
 *   node db_scripts/check-duplicate-integrity.js                 report only (same as --dry-run)
 *   node db_scripts/check-duplicate-integrity.js --dry-run       report only
 *   node db_scripts/check-duplicate-integrity.js --apply-unique  ALSO add UNIQUE(regNo) on vehicles and
 *                                                                UNIQUE(licenseNumber) on operators, but ONLY
 *                                                                when that table has zero exact duplicates
 *                                                                (NULLs are allowed any number of times; blank
 *                                                                strings count as duplicates of each other, so
 *                                                                clean those to NULL first). Idempotent.
 *
 * Nothing is ever deleted or rewritten. Stored plates/licence numbers keep their original spelling.
 * The app-level check (normalised) works with or without these indexes - the indexes only add a
 * database-level backstop for EXACT duplicates against double-click races.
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

// Same rule as src/app/lib/duplicate-guards.js normalizeDupKey.
function normalizeDupKey(value) {
    if (value === null || value === undefined) return "";
    let s = String(value).normalize("NFKC");
    s = s.replace(/[٠-٩۰-۹]/g, (ch) => {
        const cp = ch.charCodeAt(0);
        return String(cp >= 0x06f0 ? cp - 0x06f0 : cp - 0x0660);
    });
    s = s.replace(/[\s ​-‏‪-‮⁠﻿]+/g, "");
    return s.toUpperCase();
}

function groupDuplicates(rows, field) {
    const groups = new Map();
    for (const r of rows) {
        const key = normalizeDupKey(r[field]);
        if (!key) continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(r);
    }
    return [...groups.entries()].filter(([, list]) => list.length > 1);
}

async function main() {
    const apply = process.argv.includes("--apply-unique");
    const cfg = loadEnv();
    console.log(`Connecting to "${cfg.database}" at ${cfg.host}:${cfg.port}... ${apply ? "(--apply-unique)" : "(REPORT ONLY)"}`);
    const conn = await mysql.createConnection(cfg);
    let violations = 0;

    const report = (title, groups, fmt) => {
        console.log(`\n== ${title}: ${groups.length} duplicate group(s)`);
        for (const [key, list] of groups) console.log(`   [${key}] ${list.map(fmt).join("  |  ")}`);
        violations += groups.length;
    };

    const [vehicles] = await conn.query("SELECT id, vehicleCode, regNo FROM `vehicles` WHERE regNo IS NOT NULL AND regNo != ''");
    report("vehicles with the same plate", groupDuplicates(vehicles, "regNo"), (r) => `${r.vehicleCode} #${r.id} "${r.regNo}"`);

    const [operators] = await conn.query("SELECT id, operatorCode, name, licenseNumber FROM `operators` WHERE licenseNumber IS NOT NULL AND licenseNumber != ''");
    report("operators with the same licence number", groupDuplicates(operators, "licenseNumber"), (r) => `${r.operatorCode} #${r.id} ${r.name} "${r.licenseNumber}"`);

    const [customers] = await conn.query("SELECT id, customerCode, companyName FROM `customers`");
    const custGroups = groupDuplicates(customers, "companyName");
    console.log(`\n== customers with near-identical names (informational, not enforced): ${custGroups.length} group(s)`);
    for (const [key, list] of custGroups) console.log(`   [${key}] ${list.map((r) => `${r.customerCode} #${r.id} "${r.companyName}"`).join("  |  ")}`);

    const [[offTime]] = await conn.query("SELECT COUNT(*) AS n FROM `daily_time_logs` WHERE TIME(`date`) != '00:00:00'");
    console.log(`\n== daily_time_logs stamped with a time of day (legacy noon rows): ${offTime.n}`);
    console.log("   (harmless: the app now compares DATE(date); nothing is rewritten by this script)");
    const [dupLogs] = await conn.query(
        `SELECT assignmentBlockId, DATE(\`date\`) AS d, COUNT(*) AS n, GROUP_CONCAT(id) AS ids
         FROM \`daily_time_logs\` WHERE assignmentBlockId IS NOT NULL
         GROUP BY assignmentBlockId, DATE(\`date\`) HAVING COUNT(*) > 1 LIMIT 200`
    );
    console.log(`== (block, day) with more than one time log: ${dupLogs.length}`);
    for (const r of dupLogs) console.log(`   block #${r.assignmentBlockId} ${String(r.d).slice(0, 10)} logs ${r.ids}`);
    violations += dupLogs.length;

    const [dupTs] = await conn.query(
        `SELECT customerId, projectId, periodStart, periodEnd, COUNT(*) AS n, GROUP_CONCAT(timesheetCode) AS codes
         FROM \`timesheets\` WHERE customerId IS NOT NULL
         GROUP BY customerId, projectId, periodStart, periodEnd HAVING COUNT(*) > 1`
    );
    console.log(`== timesheets with the same customer/project/period: ${dupTs.length}`);
    for (const r of dupTs) console.log(`   customer #${r.customerId} project #${r.projectId} ${r.codes}`);
    violations += dupTs.length;

    if (!apply) {
        console.log(`\nReport only - nothing changed. ${violations === 0 ? "No violations found." : `${violations} group(s) to review.`}`);
        await conn.end();
        return;
    }

    const hasIndex = async (table, name) => {
        const [r] = await conn.query(`SHOW INDEX FROM \`${table}\` WHERE Key_name = ?`, [name]);
        return r.length > 0;
    };
    const addUnique = async (table, column, indexName) => {
        if (await hasIndex(table, indexName)) { console.log(`\n${indexName}: already present, skipped.`); return; }
        const [dups] = await conn.query(
            `SELECT \`${column}\` AS v, COUNT(*) AS n FROM \`${table}\` WHERE \`${column}\` IS NOT NULL GROUP BY \`${column}\` HAVING COUNT(*) > 1`
        );
        if (dups.length > 0) {
            console.log(`\n${indexName}: NOT created - ${dups.length} exact duplicate value(s) in ${table}.${column}: ${dups.slice(0, 20).map((d) => `"${d.v}" x${d.n}`).join(", ")}`);
            return;
        }
        await conn.query(`ALTER TABLE \`${table}\` ADD UNIQUE INDEX \`${indexName}\` (\`${column}\`)`);
        console.log(`\n${indexName}: created.`);
    };
    await addUnique("vehicles", "regNo", "uq_vehicles_regNo");
    await addUnique("operators", "licenseNumber", "uq_operators_licenseNumber");
    await conn.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
