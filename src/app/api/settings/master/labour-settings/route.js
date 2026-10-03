import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { z } from "zod";
import { zodErrorBody } from "@/app/lib/zod-response";

const schema = z.object({
    codePrefix: z.string().min(1).max(20).optional(),
    startingNumber: z.coerce.number().int().min(1).optional(),
    numberPadding: z.coerce.number().int().min(1).max(10).optional(),
    labourMode: z.enum(["QUANTITY", "PERSON"]).optional(),
    labourOtEnabled: z.coerce.boolean().optional(),
});

export async function GET(req) {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await verifySessionPermission(session, "Settings", "View");
    if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const [rows] = await dbTenant(`SELECT * FROM \`entity_code_settings\` WHERE entityType = 'LABOUR' LIMIT 1`);
    const row = rows[0] ?? { codePrefix: "LAB", startingNumber: 1001, numberPadding: 4 };
    return NextResponse.json({
        ...row,
        labourMode: row.labourMode === "PERSON" ? "PERSON" : "QUANTITY",
        labourOtEnabled: Number(row.labourOtEnabled ?? 1) !== 0,
    });
}

export async function PUT(req) {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canEdit = await verifySessionPermission(session, "Settings", "Edit");
    if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    try {
        const body = await req.json();
        const data = schema.parse(body);
        const [rows] = await dbTenant(`SELECT id, labourMode FROM \`entity_code_settings\` WHERE entityType = 'LABOUR' LIMIT 1`);

        // Partial update: only touch the fields that were sent. (The code-prefix editor sends
        // prefix/start/padding only — it must never reset the labour mode.)
        const sets = [];
        const vals = [];
        for (const key of ["codePrefix", "startingNumber", "numberPadding", "labourMode"]) {
            if (data[key] !== undefined) { sets.push(`${key} = ?`); vals.push(data[key]); }
        }
        if (data.labourOtEnabled !== undefined) { sets.push("labourOtEnabled = ?"); vals.push(data.labourOtEnabled ? 1 : 0); }

        if (rows.length > 0) {
            if (sets.length) await dbTenant(`UPDATE \`entity_code_settings\` SET ${sets.join(", ")} WHERE id = ?`, [...vals, rows[0].id]);
        } else {
            await dbTenant(
                `INSERT INTO \`entity_code_settings\` (entityType, codePrefix, startingNumber, numberPadding, labourMode, labourOtEnabled) VALUES ('LABOUR', ?, ?, ?, ?, ?)`,
                [data.codePrefix ?? "LAB", data.startingNumber ?? 1001, data.numberPadding ?? 4, data.labourMode ?? "QUANTITY", data.labourOtEnabled === false ? 0 : 1]
            );
        }

        // When switching mode, tell the UI how many live blocks still use the other mode.
        let otherModeActiveBlocks = 0;
        if (data.labourMode && data.labourMode !== (rows[0]?.labourMode === "PERSON" ? "PERSON" : "QUANTITY")) {
            const [cnt] = await dbTenant(
                `SELECT COUNT(*) AS c FROM assignment_blocks b
                 JOIN assignments a ON a.id = b.assignmentId
                 JOIN labours l ON l.id = b.labourTypeId
                 WHERE b.blockType = 'LABOUR' AND b.status != 'STOPPED' AND a.status IN ('ACTIVE','DRAFT')
                   AND l.labourMode != ?`,
                [data.labourMode]
            );
            otherModeActiveBlocks = Number(cnt[0]?.c || 0);
        }

        await logActivity("SETTINGS", 0, "UPDATE", `Updated labour settings: ${sets.length ? Object.entries(data).map(([k, v]) => `${k}=${v}`).join(", ") : "no changes"}`);
        const [updated] = await dbTenant(`SELECT * FROM \`entity_code_settings\` WHERE entityType = 'LABOUR' LIMIT 1`);
        return NextResponse.json({ ...updated[0], otherModeActiveBlocks });
    } catch (error) {
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Validation failed"), { status: 400 });
        return NextResponse.json({ message: "Error updating settings" }, { status: 500 });
    }
}
