import { NextResponse } from "next/server";
import { z } from "zod";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { AppError } from "@/app/lib/errors";
import { checkOperatorAvailability, lockAssignmentResources, withAvailabilityExecutor } from "@/app/lib/availability";
import { moveLogsToSplitBlock } from "@/app/lib/booking-guards";
import { zodErrorBody } from "@/app/lib/zod-response";

const changeOperatorSchema = z.object({
    changeDate: z.string().transform((val) => new Date(val)),
    newOperatorId: z.coerce.number().min(1),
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
        const { changeDate, newOperatorId, reason } = changeOperatorSchema.parse(body);

        // Split logic runs inside a transaction: fetch + availability re-check + writes must be
        // atomic, otherwise a concurrent request could pass the conflict check before either commits.
        const newBlock = await withTenantTransaction(async (tx) => {
            // Same locking as a normal save, and it MUST be the first statement of the transaction:
            // lock the new resource row before any plain read so the snapshot used by the availability
            // check below is taken after the lock is held (REPEATABLE READ), otherwise a concurrent
            // booking committed while we waited would be invisible (TOCTOU double-booking).
            await lockAssignmentResources(tx, [{ operatorId: newOperatorId }]);

            const [bRows] = await tx.execute(
                `SELECT * FROM \`assignment_blocks\` WHERE id = ? AND assignmentId = ? LIMIT 1 FOR UPDATE`,
                [blockId, assignmentId]
            );
            const originalBlock = bRows?.[0];

            if (!originalBlock) {
                throw new AppError("Assignment block not found", 404);
            }

            if (originalBlock.status === "STOPPED") {
                throw new AppError("Cannot change operator on a stopped block", 400);
            }

            // Timed-shift patterns live on the parent detour block for detour slots.
            let shiftSrc = originalBlock;
            if (originalBlock.detourBlockId) {
                const [pRows] = await tx.execute(`SELECT isTimedShift, shiftStartTime, shiftDurationHours FROM \`assignment_blocks\` WHERE id = ? LIMIT 1`, [originalBlock.detourBlockId]);
                if (pRows?.[0]) shiftSrc = pRows[0];
            }
            const shiftOptions = shiftSrc.isTimedShift
                ? { shiftStartTime: shiftSrc.shiftStartTime, shiftDurationHours: shiftSrc.shiftDurationHours }
                : null;

            const originalStart = new Date(originalBlock.startDate);
            const originalEnd = new Date(originalBlock.endDate);

            if (changeDate <= originalStart || changeDate > originalEnd) {
                throw new AppError("Change date must be within the block's current period and strictly after the start date.", 400);
            }

            // Validate availability of the new operator over the remaining window, excluding this
            // same assignment (the block being split away from is not itself a real conflict).
            const availability = await withAvailabilityExecutor(tx, () => checkOperatorAvailability(
                newOperatorId,
                changeDate,
                originalEnd,
                !!originalBlock.includeWeekendsForAutoLogs,
                assignmentId,
                shiftOptions
            ));
            if (!availability.available) {
                const conf = availability.conflicts[0];
                if (!conf) {
                    // No conflicting booking: the replacement operator itself is not ACTIVE.
                    throw new AppError("Replacement operator is not available (it is not ACTIVE).", 409);
                }
                throw new AppError(
                    `Replacement operator is already assigned to ${conf.customer} from ${new Date(conf.startDate).toDateString()} to ${new Date(conf.endDate).toDateString()}`,
                    409
                );
            }

            // Shrink the original block to end the day before the change date.
            const newOriginalEndDate = new Date(changeDate);
            newOriginalEndDate.setDate(newOriginalEndDate.getDate() - 1);

            await tx.execute(
                `UPDATE \`assignment_blocks\` SET endDate = ?, updatedAt = NOW() WHERE id = ?`,
                [newOriginalEndDate, blockId]
            );

            // Create the new segment block with the replacement operator, same vehicle.
            const [insertResult] = await tx.execute(
                `INSERT INTO \`assignment_blocks\`
                 (assignmentId, blockType, vehicleId, operatorId, withOperator, workType, isBillable, detourBlockId, billingCycle,
                  startDate, endDate, enableAutoTimeLogs, plannedOvertimeHours, includeWeekendsForAutoLogs,
                  isTimedShift, shiftStartTime, shiftDurationHours, status, createdAt, updatedAt)
                 VALUES (?, 'VEHICLE', ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', NOW(), NOW())`,
                [
                    assignmentId,
                    originalBlock.vehicleId,
                    newOperatorId,
                    originalBlock.workType ?? null,
                    originalBlock.isBillable ?? 1,
                    originalBlock.detourBlockId ?? null,
                    originalBlock.billingCycle,
                    changeDate,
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

            // Hand the old block's logs from the change date onward to the new segment (new operator +
            // rate snapshot) so the swap day is billed once, not for both operators.
            const [noRows] = await tx.execute(`SELECT hourlyRate FROM \`operators\` WHERE id = ? LIMIT 1`, [newOperatorId]);
            await moveLogsToSplitBlock(tx, {
                fromBlockId: blockId,
                toBlockId: newBlockId,
                fromDate: changeDate,
                setSql: "operatorId = ?, operatorRateSnapshot = ?",
                setParams: [newOperatorId, noRows?.[0]?.hourlyRate ?? null],
            });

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

        const logMsg = `Operator changed on block ${blockId}. New operator ID: ${newOperatorId} starting on ${changeDate.toDateString()}. Reason: ${reason || 'N/A'}`;
        await logActivity("ASSIGNMENT", assignmentId, "UPDATE", logMsg);

        return NextResponse.json({ message: "Operator changed successfully", newBlock });
    } catch (error) {
        if (error instanceof z.ZodError) {
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        }
        if (error instanceof AppError) {
            return NextResponse.json({ message: error.message }, { status: error.status });
        }
        console.error("Error changing operator:", error);
        return NextResponse.json({ message: "Error changing operator" }, { status: 500 });
    }
}
