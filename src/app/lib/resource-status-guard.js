import { dbTenant } from "@/app/lib/db";
import { operatorLiveSql } from "@/app/lib/availability";

/**
 * Guards for taking a vehicle / operator out of service (anything other than ACTIVE) while a
 * live assignment block still uses it. Moving it out of ACTIVE would strand that booking: it
 * keeps generating daily time logs (and billing) for a resource shown as unavailable elsewhere.
 * Same rule the vehicle status route already enforces (vehicles/[id]/status), shared so the
 * operator status route and the full vehicle/operator PUT edits can't bypass it.
 */

export const VEHICLE_IN_USE_MESSAGE = "Vehicle has an active assignment. Stop the assignment block first.";
export const OPERATOR_IN_USE_MESSAGE = "Operator has an active assignment. Stop or reassign the assignment block first.";

/** True when a status change should be checked: leaving/not entering ACTIVE and actually changing. */
export function isTakingOutOfService(oldStatus, newStatus) {
    return newStatus !== "ACTIVE" && newStatus !== oldStatus;
}

export async function hasActiveVehicleBlock(vehicleId, executor = dbTenant) {
    const [rows] = await executor(
        `SELECT id FROM \`assignment_blocks\` WHERE vehicleId = ? AND status = 'ACTIVE' AND endDate >= NOW() LIMIT 1`,
        [vehicleId]
    );
    return (rows?.length || 0) > 0;
}

export async function hasActiveOperatorBlock(operatorId, executor = dbTenant) {
    const [rows] = await executor(
        `SELECT id FROM \`assignment_blocks\`
         WHERE operatorId = ? AND status = 'ACTIVE' AND endDate >= NOW() AND ${operatorLiveSql("")}
         LIMIT 1`,
        [operatorId]
    );
    return (rows?.length || 0) > 0;
}
