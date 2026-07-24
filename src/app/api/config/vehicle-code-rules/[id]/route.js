import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { AppError } from "@/app/lib/errors";

export async function PUT(req, { params }) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Settings", "Edit");
        if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        const { id } = await params;
        const data = await req.json();

        await dbTenant(`
            UPDATE \`vehicle_code_rules\`
            SET prefix = ?, startingNumber = ?, padding = ?, defaultRentCycle = ?, updatedAt = NOW()
            WHERE id = ?
        `, [data.prefix, parseInt(data.startingNumber), parseInt(data.padding), data.defaultRentCycle || "DAILY", id]);

        const [rows] = await dbTenant("SELECT * FROM `vehicle_code_rules` WHERE id = ?", [id]);
        await logActivity("CONFIG", Number(id), "UPDATE", `Vehicle code rule updated`);
        return NextResponse.json(rows[0]);
    } catch (error) {
        console.error("Error updating vehicle code rule:", error);
        return NextResponse.json({ message: "Error updating code rule" }, { status: 500 });
    }
}

export async function DELETE(req, { params }) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Settings", "Edit");
        if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        const { id } = await params;

        // FOR UPDATE locks the counted rows for the duration of the transaction, so a second
        // concurrent delete of a different rule blocks until this one commits/rolls back —
        // without it, two requests could both see count=2 and both pass the guard, leaving zero
        // rows (a TOCTOU race).
        await withTenantTransaction(async (tx) => {
            const [rows] = await tx.execute("SELECT COUNT(*) as count FROM `vehicle_code_rules` FOR UPDATE");
            if (rows[0].count <= 1) {
                throw new AppError("Cannot delete the last prefix rule", 400);
            }
            await tx.execute("DELETE FROM `vehicle_code_rules` WHERE id = ?", [id]);
        });

        await logActivity("CONFIG", Number(id), "DELETE", `Vehicle code rule deleted`);
        return NextResponse.json({ success: true });
    } catch (error) {
        if (error instanceof AppError) {
            return NextResponse.json({ message: error.message }, { status: error.status });
        }
        console.error("Error deleting vehicle code rule:", error);
        return NextResponse.json({ message: "Error deleting code rule" }, { status: 500 });
    }
}
