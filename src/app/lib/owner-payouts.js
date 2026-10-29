// Server helpers for third-party owner payouts: route guard, sequential codes and statement-line building.
// (Not "payments": lib/payments is the platform's Stripe gateway for subscription orders.)
import { NextResponse } from "next/server";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { resolveTerms, computeLine } from "@/app/lib/owner-payout-calc";
import { isOwnerModuleEnabled } from "@/app/lib/owner-module";

// Session + permission in one step. Returns { error: NextResponse } or { session }.
// (No plan flag: RentO_HIGHWAY is a single standalone instance; the on/off switch is Settings > Third-Party Owners.)
export async function guardPayouts(moduleName, action) {
    const session = await getSession();
    if (!session) return { error: NextResponse.json({ message: "Unauthorized" }, { status: 401 }) };
    if (!(await isOwnerModuleEnabled())) {
        return { error: NextResponse.json({ message: "Owner management is switched off. Turn it on in Settings > Third-Party Owners." }, { status: 403 }) };
    }
    if (!(await verifySessionPermission(session, moduleName, action))) {
        return { error: NextResponse.json({ message: "Forbidden" }, { status: 403 }) };
    }
    return { session };
}

const CODE_DEFAULTS = {
    SUPPLIER: { prefix: "SUP", padding: 4, table: "suppliers", field: "supplierCode" },
    OWNER_STATEMENT: { prefix: "OST", padding: 5, table: "owner_statements", field: "statementCode" },
    OWNER_PAYOUT: { prefix: "OPY", padding: 5, table: "owner_payouts", field: "payoutCode" },
};

// Payables are financial documents: monotonic so a deleted draft never lets a number be reused.
export async function generateOwnerCode(tx, entityType) {
    const d = CODE_DEFAULTS[entityType];
    const { code } = await reserveSequentialCode(tx, {
        tableName: "entity_code_settings",
        createSql: "INSERT INTO `entity_code_settings` (entityType, codePrefix, startingNumber, numberPadding) VALUES (?, ?, ?, ?)",
        createParams: [entityType, d.prefix, 1, d.padding],
        whereKey: "entityType",
        whereValue: entityType,
        prefixField: "codePrefix",
        numberField: "startingNumber",
        paddingField: "numberPadding",
        separator: "-",
        entityTableName: d.table,
        entityCodeField: d.field,
        monotonic: true,
    });
    return code;
}

const dayStart = (d) => `${String(d).slice(0, 10)} 00:00:00`;
const dayEnd = (d) => `${String(d).slice(0, 10)} 23:59:59.999`;

// Builds one statement line per THIRD_PARTY vehicle linked to the owner, from DTLs (the source of truth).
// exec(sql, params) -> [rows]. Vehicle-only: operator cost is not part of the owner's payout.
export async function buildStatementLines(exec, supplierId, periodStart, periodEnd) {
    const [[supplier]] = await exec("SELECT * FROM `suppliers` WHERE id = ?", [supplierId]);
    if (!supplier) return null;
    const [[settings]] = await exec("SELECT * FROM `third_party_settings` ORDER BY id ASC LIMIT 1", []);
    const [[company]] = await exec("SELECT * FROM `company_settings` ORDER BY id ASC LIMIT 1", []);
    const monthlyRateBasis = company?.monthlyRateBasis || "FIXED_30";
    const [vehicles] = await exec(
        "SELECT * FROM `vehicles` WHERE supplierId = ? AND ownership = 'THIRD_PARTY' ORDER BY vehicleCode ASC",
        [supplierId]
    );

    const lines = [];
    for (const vehicle of vehicles) {
        const terms = resolveTerms({ vehicle, supplier, settings: settings || {} });
        const [dtls] = await exec(
            `SELECT DATE_FORMAT(date, '%Y-%m-%d') AS dateStr, workedHours FROM \`daily_time_logs\`
             WHERE vehicleId = ? AND blockType = 'VEHICLE' AND date >= ? AND date <= ?`,
            [vehicle.id, dayStart(periodStart), dayEnd(periodEnd)]
        );
        let billedAmount = 0;
        let unbilledDays = 0;
        if (terms.method === "PERCENT_OF_BILLED") {
            const [tl] = await exec(
                `SELECT DATE_FORMAT(tl.date, '%Y-%m-%d') AS dateStr, tl.calculatedAmount FROM \`timesheet_lines\` tl
                 JOIN \`timesheets\` t ON t.id = tl.timesheetId
                 WHERE tl.vehicleId = ? AND tl.blockType = 'VEHICLE' AND tl.isBillable = 1
                   AND t.isInternal = 0 AND t.status IN ('EXPORTED','INVOICED') AND tl.date >= ? AND tl.date <= ?`,
                [vehicle.id, dayStart(periodStart), dayEnd(periodEnd)]
            );
            billedAmount = tl.reduce((s, r) => s + Number(r.calculatedAmount || 0), 0);
            const billedDays = new Set(tl.map((r) => r.dateStr));
            unbilledDays = new Set(dtls.map((r) => r.dateStr).filter((d) => !billedDays.has(d))).size;
        }
        const calc = computeLine({
            terms,
            dtls: dtls.map((r) => ({ date: r.dateStr, workedHours: r.workedHours })),
            billedAmount, periodStart: String(periodStart).slice(0, 10), periodEnd: String(periodEnd).slice(0, 10), monthlyRateBasis,
        });
        let note = calc.note;
        if (!note && unbilledDays > 0) note = `${unbilledDays} worked day(s) not on a generated timesheet yet - excluded`;
        lines.push({
            vehicleId: vehicle.id,
            vehicleLabel: [vehicle.vehicleCode, vehicle.regNo].filter(Boolean).join(" - "),
            method: terms.method,
            rateType: terms.method === "FIXED_RATE" ? terms.rateType : null,
            rate: terms.method === "FIXED_RATE" ? terms.rate : null,
            percentage: terms.method === "PERCENT_OF_BILLED" ? terms.percentage : null,
            monthlyAmount: terms.method === "FIXED_MONTHLY" ? terms.monthlyAmount : null,
            termsSource: terms.source,
            days: calc.days, hours: calc.hours, baseAmount: calc.baseAmount, amount: calc.amount, note,
        });
    }
    return { supplier, lines, total: lines.reduce((s, l) => s + l.amount, 0) };
}

export async function insertStatementLines(tx, statementId, lines) {
    for (const l of lines) {
        await tx.execute(
            `INSERT INTO \`owner_statement_lines\`
             (statementId, vehicleId, vehicleLabel, method, rateType, rate, percentage, monthlyAmount, termsSource, days, hours, baseAmount, amount, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [statementId, l.vehicleId, l.vehicleLabel, l.method, l.rateType, l.rate, l.percentage, l.monthlyAmount, l.termsSource, l.days, l.hours, l.baseAmount, l.amount, l.note]
        );
    }
}

// Statements of one owner whose period overlaps [start, end] and are not cancelled: the same DTL must not be paid twice.
export async function findOverlappingStatement(exec, supplierId, periodStart, periodEnd, excludeId = null) {
    const [rows] = await exec(
        `SELECT id, statementCode FROM \`owner_statements\`
         WHERE supplierId = ? AND status <> 'CANCELLED' AND periodStart <= ? AND periodEnd >= ?${excludeId ? " AND id <> ?" : ""} LIMIT 1`,
        [supplierId, String(periodEnd).slice(0, 10), String(periodStart).slice(0, 10), ...(excludeId ? [excludeId] : [])]
    );
    return rows[0] || null;
}
