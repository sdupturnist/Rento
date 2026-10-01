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
        const [[{ c: oCount }]] = await dbTenant(`SELECT COUNT(*) as c FROM \`operator_documents\` WHERE documentTypeId = ?`, [id]);
        if (oCount > 0) return NextResponse.json({ message: "Cannot delete document type as it is used by existing documents" }, { status: 400 });

        const [dtRows] = await dbTenant(`SELECT name FROM \`operator_document_types\` WHERE id = ? LIMIT 1`, [id]);
        const dtName = dtRows?.[0]?.name ?? id;
        await dbTenant(`DELETE FROM \`operator_document_types\` WHERE id = ?`, [id]);
        await logActivity("OPERATOR_DOC_TYPE", id, "DELETE", `Deleted operator document type: ${dtName}`);
        return NextResponse.json({ message: "Document type deleted" });
    } catch (error) {
        console.error("Error deleting document type:", error);
        return NextResponse.json({ message: "Error deleting document type" }, { status: 500 });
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

        const [dupes] = await dbTenant(`SELECT id FROM \`operator_document_types\` WHERE name = ? AND id != ? LIMIT 1`, [name, id]);
        if (dupes?.length) return NextResponse.json({ message: "A operator document type with this name already exists" }, { status: 409 });

        const [existing] = await dbTenant(`SELECT id FROM \`operator_document_types\` WHERE id = ? LIMIT 1`, [id]);
        if (!existing?.length) return NextResponse.json({ message: "Not found" }, { status: 404 });

        await dbTenant(`UPDATE \`operator_document_types\` SET name = ?, updatedAt = NOW() WHERE id = ?`, [name, id]);
        const [rows] = await dbTenant(`SELECT * FROM \`operator_document_types\` WHERE id = ? LIMIT 1`, [id]);
        await logActivity("OPERATOR_DOC_TYPE", id, "UPDATE", `Updated operator document type: ${name}`);
        return NextResponse.json(rows[0]);
    } catch (error) {
        console.error("Error updating operator document type:", error);
        return NextResponse.json({ message: "Error updating operator document type" }, { status: 500 });
    }
}
