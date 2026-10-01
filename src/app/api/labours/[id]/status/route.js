import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { LABOUR_PERSON_STATUSES } from "@/app/lib/labour-schema";

export async function PATCH(req, context) {
    try {
        const params = await context.params;
        const id = parseInt(params.id);
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Labours", "Edit");
        if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        if (isNaN(id)) return NextResponse.json({ message: "Invalid ID" }, { status: 400 });

        const { status } = await req.json();
        const [rows] = await dbTenant("SELECT status, labourType, labourMode FROM `labours` WHERE id = ? LIMIT 1", [id]);
        if (!rows || rows.length === 0) return NextResponse.json({ message: "Labour not found" }, { status: 404 });
        const existing = rows[0];

        // Quantity-mode labour types only support ACTIVE / INACTIVE.
        const allowed = existing.labourMode === "PERSON" ? LABOUR_PERSON_STATUSES : ["ACTIVE", "INACTIVE"];
        if (!status || !allowed.includes(status)) return NextResponse.json({ message: "Invalid status" }, { status: 400 });

        await dbTenant("UPDATE `labours` SET status = ?, updatedAt = NOW() WHERE id = ?", [status, id]);
        await logActivity("LABOUR", id, "STATUS_CHANGE", `Changed status for ${existing.labourType} from ${existing.status} to ${status}`);

        const [updated] = await dbTenant("SELECT * FROM `labours` WHERE id = ? LIMIT 1", [id]);
        return NextResponse.json(updated[0]);
    } catch (error) {
        console.error("Error updating labour status:", error);
        return NextResponse.json({ message: "Internal server error" }, { status: 500 });
    }
}
