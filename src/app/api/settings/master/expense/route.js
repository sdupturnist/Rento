import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { ensureExpenseVatColumns } from "@/app/lib/expense-vat-columns";

// A category has at most one level of sub-categories: a parent must be a top-level type, and a type that already has
// sub-categories cannot itself become a sub-category. `parentId` null/"" = top-level.
async function checkParent(id, parentId) {
    if (parentId === null || parentId === undefined || parentId === "") return { parentId: null };
    const pid = parseInt(parentId);
    if (!Number.isInteger(pid) || pid <= 0) return { error: "Invalid category" };
    if (id && pid === id) return { error: "A category cannot be its own parent" };
    const [rows] = await dbTenant("SELECT id, parentId FROM `expense_types` WHERE id = ? LIMIT 1", [pid]);
    if (!rows[0]) return { error: "Category not found" };
    if (rows[0].parentId) return { error: "Sub-categories cannot have sub-categories" };
    if (id) {
        const [kids] = await dbTenant("SELECT COUNT(*) AS n FROM `expense_types` WHERE parentId = ?", [id]);
        if (kids[0].n > 0) return { error: "This category has sub-categories, so it cannot become a sub-category itself" };
    }
    return { parentId: pid };
}

export async function GET() {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canView = await verifySessionPermission(session, "Settings", "View");
        if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        await ensureExpenseVatColumns();
        const [types] = await dbTenant("SELECT * FROM `expense_types` ORDER BY name ASC");
        return NextResponse.json(types || []);
    } catch (error) {
        console.error("Error fetching expense types:", error);
        return NextResponse.json({ message: "Error fetching expense types" }, { status: 500 });
    }
}

export async function POST(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Settings", "Edit");
        if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        await ensureExpenseVatColumns();
        const { name, parentId, vatDefault } = await request.json();
        if (!name || !String(name).trim()) return NextResponse.json({ message: "Name is required" }, { status: 400 });
        const parent = await checkParent(null, parentId);
        if (parent.error) return NextResponse.json({ message: parent.error }, { status: 400 });

        const [res] = await dbTenant(`
            INSERT INTO \`expense_types\` (name, parentId, vatDefault, createdAt, updatedAt)
            VALUES (?, ?, ?, NOW(), NOW())
        `, [name.trim(), parent.parentId, vatDefault ? 1 : 0]);

        const [rows] = await dbTenant("SELECT * FROM `expense_types` WHERE id = ?", [res.insertId]);
        await logActivity("CONFIG", res.insertId, "CREATE", `Expense type created: ${name.trim()}`);
        return NextResponse.json(rows[0]);
    } catch (error) {
        if (error?.code === "ER_DUP_ENTRY") {
            return NextResponse.json({ message: "A category or sub-category with this name already exists" }, { status: 400 });
        }
        console.error("Error creating expense type:", error);
        return NextResponse.json({ message: "Error creating expense type" }, { status: 500 });
    }
}
