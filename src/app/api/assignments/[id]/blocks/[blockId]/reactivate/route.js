import { NextResponse } from "next/server";
import { z } from "zod";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { AppError } from "@/app/lib/errors";
import {
    checkVehicleAvailability,
    checkOperatorAvailability,
    checkMaterialAvailability,
    checkLabourAvailability,
    lockAssignmentResources,
    withAvailabilityExecutor,
    inactiveResourceError,
} from "@/app/lib/availability";
import { zodErrorBody } from "@/app/lib/zod-response";

const reactivateSchema = z.object({
    startDate: z.coerce.date(),
    endDate: z.coerce.date(),
    enableAutoTimeLogs: z.coerce.boolean().default(true),
    quantity: z.coerce.number().min(1).optional(),
});

// Returns a human-readable conflict message, or null if the resource is available.
async function checkResourceConflict(blockType, resource, startDate, endDate, includeWeekends, assignmentId, quantity) {
    if (blockType === "VEHICLE" && resource.vehicleId) {
        const check = await checkVehicleAvailability(resource.vehicleId, startDate, endDate, includeWeekends, assignmentId);
        if (!check.available) {
            const conf = check.conflicts[0];
            if (!conf) return (await inactiveResourceError("VEHICLE", resource.vehicleId, "this block")).message;
            return `Vehicle is already assigned to another assignment (${conf.assignmentCode}, Customer: ${conf.customer}) during ${new Date(conf.startDate).toLocaleDateString()} - ${new Date(conf.endDate).toLocaleDateString()}.`;
        }
        if (resource.withOperator && resource.operatorId) {
            const opCheck = await checkOperatorAvailability(resource.operatorId, startDate, endDate, includeWeekends, assignmentId);
            if (!opCheck.available) {
                const conf = opCheck.conflicts[0];
                if (!conf) return (await inactiveResourceError("OPERATOR", resource.operatorId, "this block")).message;
                return `Operator is already assigned to another assignment (${conf.assignmentCode}, Customer: ${conf.customer}) during ${new Date(conf.startDate).toLocaleDateString()} - ${new Date(conf.endDate).toLocaleDateString()}.`;
            }
        }
    } else if (blockType === "OPERATOR" && resource.operatorId) {
        const check = await checkOperatorAvailability(resource.operatorId, startDate, endDate, includeWeekends, assignmentId);
        if (!check.available) {
            const conf = check.conflicts[0];
            if (!conf) return (await inactiveResourceError("OPERATOR", resource.operatorId, "this block")).message;
            return `Operator is already assigned to another assignment (${conf.assignmentCode}, Customer: ${conf.customer}) during ${new Date(conf.startDate).toLocaleDateString()} - ${new Date(conf.endDate).toLocaleDateString()}.`;
        }
    } else if (blockType === "MATERIAL" && resource.materialId) {
        const qty = quantity ?? resource.quantity;
        const check = await checkMaterialAvailability(resource.materialId, startDate, endDate, qty, assignmentId);
        if (!check.available) {
            return `Only ${check.availableQuantity} of this material available for the selected period (requested ${qty}, total ${check.totalQuantity}).`;
        }
    } else if (blockType === "LABOUR" && resource.labourTypeId) {
        const qty = quantity ?? resource.quantity;
        const check = await checkLabourAvailability(resource.labourTypeId, startDate, endDate, qty, assignmentId);
        if (!check.available) {
            return `Only ${check.availableQuantity} of this labour type available for the selected period (requested ${qty}, total ${check.totalQuantity}).`;
        }
    }
    return null;
}

export async function POST(request, { params }) {
    try {
        const session = await getSession();
        if (!session)
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Assignment", "Edit");
        if (!canEdit)
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const { id, blockId } = await params;
        const assignmentId = parseInt(id);
        const bId = parseInt(blockId);

        const body = await request.json();
        const data = reactivateSchema.parse(body);

        if (data.startDate > data.endDate)
            return NextResponse.json({ message: "Start date must be before end date" }, { status: 400 });

        const [bRows] = await dbTenant(`SELECT * FROM \`assignment_blocks\` WHERE id = ? LIMIT 1`, [bId]);
        if (!bRows || bRows.length === 0)
            return NextResponse.json({ message: "Assignment Block not found" }, { status: 404 });
        const block = bRows[0];

        if (block.assignmentId !== assignmentId)
            return NextResponse.json({ message: "Block does not belong to this assignment" }, { status: 400 });

        if (block.status !== "STOPPED")
            return NextResponse.json({ message: `Block is not stopped (current status: ${block.status})` }, { status: 400 });

        const [aRows] = await dbTenant(`SELECT * FROM \`assignments\` WHERE id = ? LIMIT 1`, [assignmentId]);
        const assignment = aRows?.[0];
        if (!assignment)
            return NextResponse.json({ message: "Assignment not found" }, { status: 404 });

        if (assignment.status === "COMPLETED")
            return NextResponse.json({ message: "Cannot reactivate a block on a completed assignment." }, { status: 400 });

        if (data.startDate < new Date(assignment.startDate) || data.endDate > new Date(assignment.endDate))
            return NextResponse.json({ message: "Block dates must fall within the assignment date range." }, { status: 400 });

        const blockType = block.blockType || "VEHICLE";
        const includeWeekends = !!block.includeWeekendsForAutoLogs;

        let children = [];
        if (blockType === "DETOUR") {
            const [childRows] = await dbTenant(`SELECT * FROM \`assignment_blocks\` WHERE detourBlockId = ?`, [bId]);
            children = childRows || [];
        }

        // Lock resource rows, re-check availability, and write the reactivation inside a
        // single transaction — otherwise two concurrent reactivate/booking requests for the
        // same vehicle/operator/material/labour could both pass the availability check before
        // either commits (TOCTOU double-booking).
        const updatedBlock = await withTenantTransaction(async (tx) => {
            await lockAssignmentResources(tx, blockType === "DETOUR" ? children : [block]);

            // Run the availability reads on this transaction's connection (no second pooled connection).
            await withAvailabilityExecutor(tx, async () => {
            if (blockType === "DETOUR") {
                for (const child of children) {
                    const childType = child.blockType || "VEHICLE";
                    const conflictMsg = await checkResourceConflict(
                        childType, child, data.startDate, data.endDate, !!child.includeWeekendsForAutoLogs, assignmentId
                    );
                    if (conflictMsg) {
                        throw new AppError(`Cannot reactivate: ${conflictMsg} (${childType.toLowerCase()} slot in this detour)`, 409);
                    }
                }
            } else {
                const conflictMsg = await checkResourceConflict(blockType, block, data.startDate, data.endDate, includeWeekends, assignmentId, data.quantity);
                if (conflictMsg) {
                    throw new AppError(`Cannot reactivate: ${conflictMsg}`, 409);
                }
            }
            });

            // Reactivating redefines this block's active window to the new dates — it does not
            // preserve the old (pre-stop) start date. History is not lost: existing daily_time_logs
            // rows for this block keep their own dates/snapshots regardless of the block's current range.
            const fields = ["status = 'ACTIVE'", "startDate = ?", "endDate = ?", "enableAutoTimeLogs = ?"];
            const values = [data.startDate, data.endDate, data.enableAutoTimeLogs ? 1 : 0];
            if ((blockType === "MATERIAL" || blockType === "LABOUR") && data.quantity !== undefined) {
                fields.push("quantity = ?");
                values.push(data.quantity);
            }
            fields.push("updatedAt = NOW()");
            values.push(bId);

            await tx.execute(`UPDATE \`assignment_blocks\` SET ${fields.join(", ")} WHERE id = ?`, values);

            // Children mirror the parent detour's date range (they have no independent dates in the UI).
            if (blockType === "DETOUR" && children.length > 0) {
                for (const child of children) {
                    await tx.execute(
                        `UPDATE \`assignment_blocks\` SET status = 'ACTIVE', startDate = ?, endDate = ?, enableAutoTimeLogs = ?, updatedAt = NOW() WHERE id = ?`,
                        [data.startDate, data.endDate, data.enableAutoTimeLogs ? 1 : 0, child.id]
                    );
                }
            }

            const [updRows] = await tx.execute(`SELECT * FROM \`assignment_blocks\` WHERE id = ? LIMIT 1`, [bId]);
            return updRows[0];
        });

        await logActivity("ASSIGNMENT", assignmentId, "UPDATE", `Reactivated ${blockType.toLowerCase()} block (ID ${bId}) — dates changed from ${new Date(block.startDate).toLocaleDateString()} - ${new Date(block.endDate).toLocaleDateString()} to ${data.startDate.toLocaleDateString()} - ${data.endDate.toLocaleDateString()}`);

        return NextResponse.json({ message: "Block reactivated successfully", block: updatedBlock });
    } catch (error) {
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        if (error instanceof AppError)
            return NextResponse.json({ message: error.message }, { status: error.status });
        console.error("Error reactivating block:", error);
        return NextResponse.json({ message: "Error reactivating block" }, { status: 500 });
    }
}
