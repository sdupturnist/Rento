import { NextResponse } from "next/server";
import { z } from "zod";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { AppError } from "@/app/lib/errors";
import { checkVehicleAvailability } from "@/app/lib/availability";

const replaceVehicleSchema = z.object({
    replacementDate: z.string().transform((val) => new Date(val)),
    newVehicleId: z.coerce.number().min(1),
    reason: z.string().optional()
});

export async function POST(request, { params }) {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

    const canEdit = await verifySessionPermission(session, "Assignment", "Edit");
    if (!canEdit) {
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }

    const assignmentId = parseInt((await params).id);
    const blockId = parseInt((await params).blockId);

    try {
        const body = await request.json();
        const { replacementDate, newVehicleId, reason } = replaceVehicleSchema.parse(body);

        // Split logic runs inside a transaction: fetch + availability re-check + writes must be
        // atomic, otherwise a concurrent request could pass the conflict check before either commits.
        const newBlock = await withTenantTransaction(async (tx) => {
            const [bRows] = await tx.execute(
                `SELECT * FROM \`assignment_blocks\` WHERE id = ? AND assignmentId = ? LIMIT 1`,
                [blockId, assignmentId]
            );
            const originalBlock = bRows?.[0];

            if (!originalBlock) {
                throw new AppError("Assignment block not found", 404);
            }

            if (originalBlock.status === "STOPPED") {
                throw new AppError("Cannot replace vehicle on a stopped block", 400);
            }

            const originalStart = new Date(originalBlock.startDate);
            const originalEnd = new Date(originalBlock.endDate);

            if (replacementDate <= originalStart || replacementDate > originalEnd) {
                throw new AppError("Replacement date must be within the block's current period and strictly after the start date.", 400);
            }

            // Validate availability of the new vehicle over the remaining window, excluding this
            // same assignment (the block being split away from is not itself a real conflict).
            const availability = await checkVehicleAvailability(
                newVehicleId,
                replacementDate,
                originalEnd,
                !!originalBlock.includeWeekendsForAutoLogs,
                assignmentId
            );
            if (!availability.available) {
                const conf = availability.conflicts[0];
                throw new AppError(
                    `Replacement vehicle is already assigned to ${conf.customer} from ${new Date(conf.startDate).toDateString()} to ${new Date(conf.endDate).toDateString()}`,
                    409
                );
            }

            // Also check if the replacement vehicle is under maintenance.
            const [vRows] = await tx.execute(
                `SELECT status, vehicleCode FROM \`vehicles\` WHERE id = ? LIMIT 1`,
                [newVehicleId]
            );
            if (vRows?.[0]?.status === "UNDER_MAINTENANCE") {
                throw new AppError(`Cannot assign replacement vehicle: ${vRows[0].vehicleCode} is under maintenance.`, 400);
            }

            // Shrink the original block to end the day before the replacement date.
            const newOriginalEndDate = new Date(replacementDate);
            newOriginalEndDate.setDate(newOriginalEndDate.getDate() - 1);

            await tx.execute(
                `UPDATE \`assignment_blocks\` SET endDate = ?, updatedAt = NOW() WHERE id = ?`,
                [newOriginalEndDate, blockId]
            );

            // Create the new segment block with the replacement vehicle, same operator.
            const [insertResult] = await tx.execute(
                `INSERT INTO \`assignment_blocks\`
                 (assignmentId, blockType, vehicleId, operatorId, withOperator, billingCycle,
                  startDate, endDate, enableAutoTimeLogs, plannedOvertimeHours, includeWeekendsForAutoLogs,
                  isTimedShift, shiftStartTime, shiftDurationHours, status, createdAt, updatedAt)
                 VALUES (?, 'VEHICLE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', NOW(), NOW())`,
                [
                    assignmentId,
                    newVehicleId,
                    originalBlock.operatorId,
                    originalBlock.withOperator,
                    originalBlock.billingCycle,
                    replacementDate,
                    originalBlock.endDate,
                    originalBlock.enableAutoTimeLogs,
                    originalBlock.plannedOvertimeHours,
                    originalBlock.includeWeekendsForAutoLogs,
                    originalBlock.isTimedShift,
                    originalBlock.shiftStartTime,
                    originalBlock.shiftDurationHours,
                ]
            );
            const newBlockId = insertResult.insertId;

            const [attachments] = await tx.execute(
                `SELECT name, url, remarks FROM \`assignment_block_attachments\` WHERE assignmentBlockId = ?`,
                [blockId]
            );
            for (const att of attachments || []) {
                await tx.execute(
                    `INSERT INTO \`assignment_block_attachments\` (assignmentBlockId, name, url, remarks, createdAt) VALUES (?, ?, ?, ?, NOW())`,
                    [newBlockId, att.name, att.url, att.remarks]
                );
            }

            const [newRows] = await tx.execute(`SELECT * FROM \`assignment_blocks\` WHERE id = ? LIMIT 1`, [newBlockId]);
            return newRows[0];
        });

        const logMsg = `Vehicle replaced on block ${blockId}. New vehicle ID: ${newVehicleId} starting on ${replacementDate.toDateString()}. Reason: ${reason || 'N/A'}`;
        await logActivity("ASSIGNMENT", assignmentId, "UPDATE", logMsg);

        return NextResponse.json({ message: "Vehicle replaced successfully", newBlock });
    } catch (error) {
        if (error instanceof z.ZodError) {
            return NextResponse.json({ message: "Validation error", errors: error.issues }, { status: 400 });
        }
        if (error instanceof AppError) {
            return NextResponse.json({ message: error.message }, { status: error.status });
        }
        console.error("Error replacing vehicle:", error);
        return NextResponse.json({ message: "Error replacing vehicle" }, { status: 500 });
    }
}
