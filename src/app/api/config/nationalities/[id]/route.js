import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";

export async function DELETE(request, props) {
    const params = await props.params;
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canEdit = await verifySessionPermission(session, "Settings", "Edit");
    if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    const id = parseInt(params.id);

    if (isNaN(id)) return NextResponse.json({ message: "Invalid ID" }, { status: 400 });

    try {
        const [[{ c: oCount }]] = await dbTenant(`SELECT COUNT(*) as c FROM \`operators\` WHERE nationalityId = ?`, [id]);
        if (oCount > 0) return NextResponse.json({ message: "Cannot delete nationality as it is used by operators" }, { status: 400 });
        const [[{ c: lCount }]] = await dbTenant(`SELECT COUNT(*) as c FROM \`labours\` WHERE nationalityId = ?`, [id]);
        if (lCount > 0) return NextResponse.json({ message: "Cannot delete nationality as it is used by labours" }, { status: 400 });

        const [natRows] = await dbTenant(`SELECT name FROM \`nationalities\` WHERE id = ? LIMIT 1`, [id]);
        const natName = natRows?.[0]?.name ?? id;
        await dbTenant(`DELETE FROM \`nationalities\` WHERE id = ?`, [id]);
        await logActivity("NATIONALITY", id, "DELETE", `Deleted nationality: ${natName}`);
        return NextResponse.json({ message: "Nationality deleted" });
    } catch (error) {
        console.error("Error deleting nationality:", error);
        return NextResponse.json({ message: "Error deleting nationality" }, { status: 500 });
    }
}

export async function PUT(request, props) {
    const params = await props.params;
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canEdit = await verifySessionPermission(session, "Settings", "Edit");
    if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    const id = parseInt(params.id);
    if (isNaN(id)) return NextResponse.json({ message: "Invalid ID" }, { status: 400 });

    try {
        const body = await request.json();
        const name = String(body?.name ?? "").trim();
        if (!name) return NextResponse.json({ message: "Name is required" }, { status: 400 });

        const [dupes] = await dbTenant(`SELECT id FROM \`nationalities\` WHERE name = ? AND id != ? LIMIT 1`, [name, id]);
        if (dupes?.length) return NextResponse.json({ message: "A nationality with this name already exists" }, { status: 409 });

        const [existing] = await dbTenant(`SELECT id FROM \`nationalities\` WHERE id = ? LIMIT 1`, [id]);
        if (!existing?.length) return NextResponse.json({ message: "Not found" }, { status: 404 });

        await dbTenant(`UPDATE \`nationalities\` SET name = ?, updatedAt = NOW() WHERE id = ?`, [name, id]);
        const [rows] = await dbTenant(`SELECT * FROM \`nationalities\` WHERE id = ? LIMIT 1`, [id]);
        await logActivity("NATIONALITY", id, "UPDATE", `Updated nationality: ${name}`);
        return NextResponse.json(rows[0]);
    } catch (error) {
        console.error("Error updating nationality:", error);
        return NextResponse.json({ message: "Error updating nationality" }, { status: 500 });
    }
}
