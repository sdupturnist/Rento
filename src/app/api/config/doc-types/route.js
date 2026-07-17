import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { z } from "zod";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";

const createSchema = z.object({
    name: z.string().min(1, "Name is required"),
    category: z.enum(["VEHICLE", "OPERATOR"]),
});

export async function GET() {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await verifySessionPermission(session, "Settings", "View");
    if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    try {
        const [types] = await dbTenant("SELECT * FROM `document_types` ORDER BY name ASC");
        return NextResponse.json(types || []);
    } catch (error) {
        console.error("Error fetching document types:", error);
        return NextResponse.json({ message: "Error fetching document types" }, { status: 500 });
    }
}

export async function POST(request) {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canEdit = await verifySessionPermission(session, "Settings", "Edit");
    if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    try {
        const body = await request.json();
        const { name, category } = createSchema.parse(body);
        const [res] = await dbTenant(`
            INSERT INTO \`document_types\` (name, category, createdAt, updatedAt)
            VALUES (?, ?, NOW(), NOW())
        `, [name, category]);
        const [rows] = await dbTenant(`SELECT * FROM \`document_types\` WHERE id = ? LIMIT 1`, [res.insertId]);
        await logActivity("CONFIG", res.insertId, "CREATE", `Document type created: ${name}`);
        return NextResponse.json(rows[0]);
    } catch (error) {
        console.error("Error creating document type:", error);
        return NextResponse.json({ message: "Error creating document type" }, { status: 500 });
    }
}
