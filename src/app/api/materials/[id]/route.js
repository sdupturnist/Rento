import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { checkEntityUsage, buildUsageError, deleteIfUnused, usageConflictResponse } from "@/app/lib/entity-usage";
import { z } from "zod";
import { zodErrorBody } from "@/app/lib/zod-response";
import { LEN, MAX_INT, maxText, requiredText, moneyNumber } from "@/app/lib/field-limits";

const updateSchema = z.object({
    name: requiredText(LEN.materialName, "Name"),
    totalQuantity: z.number().min(0).max(MAX_INT, `Total quantity must be at most ${MAX_INT}`),
    costPerDay: moneyNumber("Cost per day"),
    status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
    remarks: maxText(LEN.longText, "Remarks").optional().nullable(),
});

export async function GET(request, props) {
    const params = await props.params;
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await verifySessionPermission(session, "Materials", "View");
    if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt(params.id);
    const [rows] = await dbTenant(`SELECT * FROM \`materials\` WHERE id = ? LIMIT 1`, [id]);
    if (!rows || rows.length === 0)
        return NextResponse.json({ message: "Material not found" }, { status: 404 });
    return NextResponse.json(rows[0]);
}

export async function PUT(request, props) {
    const params = await props.params;
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Materials", "Edit");
        if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const id = parseInt(params.id);
        const body = await request.json();
        const data = updateSchema.parse(body);

        await dbTenant(
            `UPDATE \`materials\` SET name = ?, totalQuantity = ?, costPerDay = ?, status = ?, remarks = ?, updatedAt = NOW()
             WHERE id = ?`,
            [data.name, data.totalQuantity, data.costPerDay, data.status, data.remarks ?? null, id]
        );

        await logActivity("MATERIAL", id, "UPDATE", `Updated material: ${data.name}`);
        const [rows] = await dbTenant(`SELECT * FROM \`materials\` WHERE id = ? LIMIT 1`, [id]);
        return NextResponse.json(rows[0]);
    } catch (error) {
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Validation failed"), { status: 400 });
        console.error("PUT material error:", error);
        return NextResponse.json({ message: "Error updating material" }, { status: 500 });
    }
}

export async function DELETE(request, props) {
    const params = await props.params;
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canDelete = await verifySessionPermission(session, "Materials", "Delete");
        if (!canDelete) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const id = parseInt(params.id);

        const [rows] = await dbTenant(`SELECT name, materialCode FROM \`materials\` WHERE id = ? LIMIT 1`, [id]);
        if (!rows || rows.length === 0)
            return NextResponse.json({ message: "Material not found" }, { status: 404 });
        const material = rows[0];

        const { inUse, usedIn, counts } = await checkEntityUsage("material", id);
        if (inUse)
            return NextResponse.json({ message: buildUsageError(usedIn, counts) }, { status: 409 });

        await deleteIfUnused({ entityType: "material", table: "materials", id }, async (tx) => {
            await tx.execute(`DELETE FROM \`materials\` WHERE id = ?`, [id]);
        });
        await logActivity("MATERIAL", id, "DELETE", `Deleted material: ${material.name} (${material.materialCode})`);
        return NextResponse.json({ message: "Material deleted successfully." });
    } catch (error) {
        console.error("DELETE material error:", error);
        const conflict = usageConflictResponse(error);
        if (conflict) return conflict;
        return NextResponse.json({ message: "Error deleting material" }, { status: 500 });
    }
}
