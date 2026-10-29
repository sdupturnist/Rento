import { NextResponse } from "next/server";
import { z } from "zod";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { zodErrorBody } from "@/app/lib/zod-response";
import { ensureOwnerModuleColumn } from "@/app/lib/owner-module";

// codePrefix 1-20 chars [A-Za-z0-9_-], next number >= 1, padding 1-10 (entity_code_settings.codePrefix is varchar(20)).
const codeRule = z.object({
    codePrefix: z.string().trim().min(1, "Prefix is required").max(20, "Prefix must be at most 20 characters").regex(/^[A-Za-z0-9_-]+$/, "Prefix may only contain letters, digits, '-' and '_'"),
    startingNumber: z.coerce.number().int().min(1).max(999999999),
    numberPadding: z.coerce.number().int().min(1).max(10),
});

const CODE_TYPES = {
    supplier: { entityType: "SUPPLIER", prefix: "SUP", padding: 4 },
    statement: { entityType: "OWNER_STATEMENT", prefix: "OST", padding: 5 },
    payout: { entityType: "OWNER_PAYOUT", prefix: "OPY", padding: 5 },
};

const schema = z.object({
    ownersEnabled: z.boolean().optional(),
    defaultMethod: z.enum(["FIXED_RATE", "PERCENT_OF_BILLED", "FIXED_MONTHLY"]),
    defaultRateType: z.enum(["DAILY", "HOURLY"]),
    defaultRate: z.coerce.number().min(0).max(9999999999),
    defaultPercentage: z.coerce.number().min(0).max(100),
    defaultMonthlyAmount: z.coerce.number().min(0).max(9999999999),
    codes: z.object({ supplier: codeRule, statement: codeRule, payout: codeRule }),
});

// First-use defaults, the same pattern as /api/settings/expense: insert the row when missing.
async function ensureSettings() {
    let [rows] = await dbTenant("SELECT * FROM `third_party_settings` ORDER BY id ASC LIMIT 1");
    if (!rows[0]) {
        await dbTenant("INSERT INTO `third_party_settings` (defaultMethod, defaultRateType, defaultRate, defaultPercentage, defaultMonthlyAmount) VALUES ('FIXED_RATE', 'DAILY', 0, 0, 0)");
        [rows] = await dbTenant("SELECT * FROM `third_party_settings` ORDER BY id ASC LIMIT 1");
    }
    return rows[0];
}

async function ensureCodeRow({ entityType, prefix, padding }) {
    let [rows] = await dbTenant("SELECT * FROM `entity_code_settings` WHERE entityType = ? ORDER BY id ASC LIMIT 1", [entityType]);
    if (!rows[0]) {
        await dbTenant("INSERT INTO `entity_code_settings` (entityType, codePrefix, startingNumber, numberPadding) VALUES (?, ?, 1, ?)", [entityType, prefix, padding]);
        [rows] = await dbTenant("SELECT * FROM `entity_code_settings` WHERE entityType = ? ORDER BY id ASC LIMIT 1", [entityType]);
    }
    return rows[0];
}

async function load() {
    await ensureOwnerModuleColumn();
    const settings = await ensureSettings();
    const codes = {};
    for (const [key, spec] of Object.entries(CODE_TYPES)) {
        const row = await ensureCodeRow(spec);
        codes[key] = { codePrefix: row.codePrefix, startingNumber: row.startingNumber, numberPadding: row.numberPadding };
    }
    return { ...settings, ownersEnabled: !!settings.ownersEnabled, codes };
}

export async function GET() {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        if (!(await verifySessionPermission(session, "Settings", "View"))) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        return NextResponse.json(await load());
    } catch (error) {
        console.error("Error fetching third-party settings:", error);
        return NextResponse.json({ message: "Error fetching third-party settings" }, { status: 500 });
    }
}

export async function POST(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        if (!(await verifySessionPermission(session, "Settings", "Edit"))) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        const data = schema.parse(await request.json());

        await ensureOwnerModuleColumn();
        const existing = await ensureSettings();
        await dbTenant(
            `UPDATE \`third_party_settings\` SET defaultMethod = ?, defaultRateType = ?, defaultRate = ?, defaultPercentage = ?, defaultMonthlyAmount = ?${data.ownersEnabled === undefined ? "" : ", ownersEnabled = ?"}
             WHERE id = ?`,
            [data.defaultMethod, data.defaultRateType, data.defaultRate, data.defaultPercentage, data.defaultMonthlyAmount, ...(data.ownersEnabled === undefined ? [] : [data.ownersEnabled ? 1 : 0]), existing.id]
        );
        for (const [key, spec] of Object.entries(CODE_TYPES)) {
            const row = await ensureCodeRow(spec);
            const c = data.codes[key];
            await dbTenant("UPDATE `entity_code_settings` SET codePrefix = ?, startingNumber = ?, numberPadding = ? WHERE id = ?", [c.codePrefix, c.startingNumber, c.numberPadding, row.id]);
        }
        await logActivity("SETTINGS", 0, "UPDATE", `Third-party owner settings updated (owner management ${data.ownersEnabled ? "on" : data.ownersEnabled === false ? "off" : "unchanged"})`);
        return NextResponse.json(await load());
    } catch (error) {
        if (error instanceof z.ZodError) return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        console.error("Error saving third-party settings:", error);
        return NextResponse.json({ message: "Error saving third-party settings" }, { status: 500 });
    }
}
