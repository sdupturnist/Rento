import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";

export async function PATCH(request, props) {
    try {
        const params = await props.params;
        const id = parseInt(params.id);

        const session = await getSession();
        if (!session)
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Vehicles", "Edit");
        if (!canEdit)
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const { status } = await request.json();
        const VALID_STATUSES = ["ACTIVE", "UNDER_MAINTENANCE", "INACTIVE"];
        if (!status || !VALID_STATUSES.includes(status))
            return NextResponse.json({ message: "Invalid status" }, { status: 400 });

        const [rows] = await dbTenant(`SELECT * FROM \`vehicles\` WHERE id = ? LIMIT 1`, [id]);
        if (!rows || rows.length === 0)
            return NextResponse.json({ message: "Vehicle not found" }, { status: 404 });

        const oldVehicle = rows[0];

        // Moving out of ACTIVE while an assignment is actively using this vehicle would silently
        // strand that booking (still generating daily time logs) while the vehicle shows as
        // unavailable/in maintenance elsewhere. The UI already disables this via
        // hasActiveAssignment, but that's a client-side affordance only — enforce it here too.
        if (status !== "ACTIVE") {
            const [activeBlocks] = await dbTenant(
                `SELECT id FROM \`assignment_blocks\` WHERE vehicleId = ? AND status = 'ACTIVE' AND endDate >= NOW() LIMIT 1`,
                [id]
            );
            if (activeBlocks?.length > 0) {
                return NextResponse.json(
                    { message: "Vehicle has an active assignment. Stop the assignment block first." },
                    { status: 400 }
                );
            }
        }

        await dbTenant(`UPDATE \`vehicles\` SET status = ?, updatedAt = NOW() WHERE id = ?`, [status, id]);

        const [updRows] = await dbTenant(`SELECT * FROM \`vehicles\` WHERE id = ? LIMIT 1`, [id]);

        await logActivity("VEHICLE", id, "STATUS_CHANGE", `Changed status from ${oldVehicle.status} to ${status}`);
        return NextResponse.json(updRows[0]);
    } catch (error) {
        console.error("Error updating vehicle status:", error);
        return NextResponse.json({ message: "Error updating status" }, { status: 500 });
    }
}
