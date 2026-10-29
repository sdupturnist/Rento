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

export async function PUT(request, props) {
    const params = await props.params;
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Settings", "Edit");
        if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        await ensureExpenseVatColumns();
        const body = await request.json();
        const { isActive, name } = body;
        const id = parseInt(params.id);
        if (name !== undefined && !String(name).trim()) return NextResponse.json({ message: "Name is required" }, { status: 400 });

        let updateClause = "updatedAt = NOW()";
        const updateParams = [];
        if (isActive !== undefined) {
            updateClause += ", isActive = ?";
            updateParams.push(isActive ? 1 : 0);
        }
        if (name !== undefined) {
            updateClause += ", name = ?";
            updateParams.push(name.trim());
        }
        if (body.vatDefault !== undefined) {
            updateClause += ", vatDefault = ?";
            updateParams.push(body.vatDefault ? 1 : 0);
        }
        if (body.parentId !== undefined) {
            const parent = await checkParent(id, body.parentId);
            if (parent.error) return NextResponse.json({ message: parent.error }, { status: 400 });
            updateClause += ", parentId = ?";
            updateParams.push(parent.parentId);
        }
        updateParams.push(id);

        await dbTenant(`UPDATE \`expense_types\` SET ${updateClause} WHERE id = ?`, updateParams);

        const [rows] = await dbTenant("SELECT * FROM `expense_types` WHERE id = ?", [id]);
        await logActivity("EXPENSE_TYPE", id, "UPDATE", `Updated expense type: ${rows[0]?.name ?? id}`);
        return NextResponse.json(rows[0]);
    } catch (error) {
        if (error?.code === "ER_DUP_ENTRY") {
            return NextResponse.json({ message: "A category or sub-category with this name already exists" }, { status: 400 });
        }
        console.error("Error updating expense type:", error);
        return NextResponse.json({ message: "Error updating expense type" }, { status: 500 });
    }
}

export async function DELETE(request, props) {
    const params = await props.params;
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Settings", "Edit");
        if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const id = parseInt(params.id);

        const [[{ kids }]] = await dbTenant("SELECT COUNT(*) as kids FROM `expense_types` WHERE parentId = ?", [id]);
        if (kids > 0) {
            return NextResponse.json({ message: "Delete or move this category's sub-categories first." }, { status: 400 });
        }
        const [[{ count }]] = await dbTenant("SELECT COUNT(*) as count FROM `expenses` WHERE expenseTypeId = ?", [id]);
        if (count > 0) {
            return NextResponse.json(
                { message: "Cannot delete expense type because it is used in existing expenses." },
                { status: 400 }
            );
        }

        const [etRows] = await dbTenant("SELECT name FROM `expense_types` WHERE id = ? LIMIT 1", [id]);
        const etName = etRows?.[0]?.name ?? id;
        await dbTenant("DELETE FROM `expense_types` WHERE id = ?", [id]);
        await logActivity("EXPENSE_TYPE", id, "DELETE", `Deleted expense type: ${etName}`);
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error("Error deleting expense type:", error);
        return NextResponse.json({ message: "Error deleting expense type" }, { status: 500 });
    }
}
