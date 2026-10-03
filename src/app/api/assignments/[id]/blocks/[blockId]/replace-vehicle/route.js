import { NextResponse } from "next/server";
import { z } from "zod";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { AppError } from "@/app/lib/errors";
import { checkVehicleAvailability, lockAssignmentResources, withAvailabilityExecutor } from "@/app/lib/availability";
import { moveLogsToSplitBlock } from "@/app/lib/booking-guards";
import { ensureDailyTimeLogColumns } from "@/app/lib/daily-time-log-columns";
import { zodErrorBody } from "@/app/lib/zod-response";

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
        // DDL auto-commits, so make sure rentTypeSnapshot exists BEFORE the transaction opens.
        await ensureDailyTimeLogColumns();
        const newBlock = await withTenantTransaction(async (tx) => {
            // Same locking as a normal save, and it MUST be the first statement of the transaction:
            // lock the new resource row before any plain read so the snapshot used by the availability
            // check below is taken after the lock is held (REPEATABLE READ), otherwise a concurrent
            // booking committed while we waited would be invisible (TOCTOU double-booking).
            await lockAssignmentResources(tx, [{ vehicleId: newVehicleId }]);

            const [bRows] = await tx.execute(
                `SELECT * FROM \`assignment_blocks\` WHERE id = ? AND assignmentId = ? LIMIT 1 FOR UPDATE`,
                [blockId, assignmentId]
            );
            const originalBlock = bRows?.[0];

            if (!originalBlock) {
                throw new AppError("Assignment block not found", 404);
            }

            if (originalBlock.status === "STOPPED") {
                throw new AppError("Cannot replace vehicle on a stopped block", 400);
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

            if (replacementDate <= originalStart || replacementDate > originalEnd) {
                throw new AppError("Replacement date must be within the block's current period and strictly after the start date.", 400);
            }

            // Validate availability of the new vehicle over the remaining window, excluding this
            // same assignment (the block being split away from is not itself a real conflict).
            const availability = await withAvailabilityExecutor(tx, () => checkVehicleAvailability(
                newVehicleId,
                replacementDate,
                originalEnd,
                !!originalBlock.includeWeekendsForAutoLogs,
                assignmentId,
                shiftOptions
            ));
            if (!availability.available) {
                const conf = availability.conflicts[0];
                if (!conf) {
                    // No conflicting booking: the replacement vehicle itself is not ACTIVE.
                    throw new AppError("Replacement vehicle is not available (it is not ACTIVE).", 409);
                }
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

            // Same rule the replace-vehicle picker applies in the UI (it only lists ACTIVE, i.e. not
            // registration-expired, vehicles).
            const { assertVehiclesRegistrationValid } = await import("@/app/lib/duplicate-guards");
            await assertVehiclesRegistrationValid(tx, [newVehicleId]);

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
                 (assignmentId, blockType, vehicleId, operatorId, withOperator, workType, isBillable, detourBlockId, billingCycle,
                  startDate, endDate, enableAutoTimeLogs, plannedOvertimeHours, includeWeekendsForAutoLogs,
                  isTimedShift, shiftStartTime, shiftDurationHours, status, createdAt, updatedAt)
                 VALUES (?, 'VEHICLE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', NOW(), NOW())`,
                [
                    assignmentId,
                    newVehicleId,
                    originalBlock.operatorId,
                    originalBlock.withOperator,
                    originalBlock.workType ?? null,
                    originalBlock.isBillable ?? 1,
                    originalBlock.detourBlockId ?? null,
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

            // Hand the old block's logs from the replacement date onward to the new segment (new
            // vehicle + its snapshots) so the swap day is billed once, not for both vehicles.
            const [nvRows] = await tx.execute(`SELECT regNo, baseRentAmount, baseRentType FROM \`vehicles\` WHERE id = ? LIMIT 1`, [newVehicleId]);
            await moveLogsToSplitBlock(tx, {
                fromBlockId: blockId,
                toBlockId: newBlockId,
                fromDate: replacementDate,
                // Repricing to the new vehicle: the unit travels with the rate (new vehicle's rent type).
                setSql: "vehicleId = ?, resourceNameSnapshot = ?, rateSnapshot = ?, rentTypeSnapshot = ?",
                setParams: [newVehicleId, nvRows?.[0]?.regNo ?? null, nvRows?.[0]?.baseRentAmount ?? null, nvRows?.[0]?.baseRentAmount != null ? (nvRows?.[0]?.baseRentType ?? null) : null],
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

        const logMsg = `Vehicle replaced on block ${blockId}. New vehicle ID: ${newVehicleId} starting on ${replacementDate.toDateString()}. Reason: ${reason || 'N/A'}`;
        await logActivity("ASSIGNMENT", assignmentId, "UPDATE", logMsg);

        return NextResponse.json({ message: "Vehicle replaced successfully", newBlock });
    } catch (error) {
        if (error instanceof z.ZodError) {
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        }
        if (error instanceof AppError) {
            return NextResponse.json({ message: error.message }, { status: error.status });
        }
        console.error("Error replacing vehicle:", error);
        return NextResponse.json({ message: "Error replacing vehicle" }, { status: 500 });
    }
}
