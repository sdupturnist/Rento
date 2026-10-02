const { db, withTransaction } = require("../db");

async function autoStartDueMaintenances(params = {}) {
    const now = params?.now ? new Date(params.now) : new Date();

    const [dueMaintenances] = await db(`
        SELECT id, maintenanceCode, vehicleId FROM \`maintenances\`
        WHERE status = 'SCHEDULED' AND startDate <= ?
    `, [now]);

    if (!dueMaintenances || dueMaintenances.length === 0) {
        return { started: 0, updatedMaintenances: [], skippedConflicted: [] };
    }

    const vehicleIds = [...new Set(dueMaintenances.map((m) => m.vehicleId).filter(Boolean))];

    // A vehicle currently covered by an ACTIVE/DRAFT assignment block must not be flipped to
    // UNDER_MAINTENANCE — that's exactly the conflict assignment creation itself checks for
    // (src/app/api/maintenance/route.js at creation time), but a maintenance scheduled for a
    // future date can't know about an assignment booked afterwards. Re-check now, at start time.
    let conflictedVehicleIds = new Set();
    if (vehicleIds.length > 0) {
        const [conflicted] = await db(`
            SELECT DISTINCT b.vehicleId
            FROM \`assignment_blocks\` b
            JOIN \`assignments\` a ON a.id = b.assignmentId
            WHERE b.vehicleId IN (${vehicleIds.map(() => '?').join(',')})
              AND b.status != 'STOPPED'
              AND a.status IN ('ACTIVE', 'DRAFT')
              AND b.startDate <= ? AND b.endDate >= ?
        `, [...vehicleIds, now, now]);
        conflictedVehicleIds = new Set((conflicted || []).map((r) => r.vehicleId));
    }

    const startable = dueMaintenances.filter((m) => !m.vehicleId || !conflictedVehicleIds.has(m.vehicleId));
    const skipped = dueMaintenances.filter((m) => m.vehicleId && conflictedVehicleIds.has(m.vehicleId));

    if (skipped.length > 0) {
        for (const m of skipped) {
            console.warn(
                `[maintenanceAutoStart] Skipped ${m.maintenanceCode || `#${m.id}`}: vehicle ${m.vehicleId} ` +
                `has an active assignment covering today. Needs manual review.`
            );
        }
    }

    if (startable.length === 0) {
        return { started: 0, updatedMaintenances: [], skippedConflicted: skipped.map((m) => m.maintenanceCode).filter(Boolean) };
    }

    const ids = startable.map((m) => m.id);
    const startableVehicleIds = [...new Set(startable.map((m) => m.vehicleId).filter(Boolean))];

    await withTransaction(async (connection) => {
        // Re-filter by status='SCHEDULED' here too — a concurrent web-app change between the
        // SELECT above and this UPDATE (e.g. someone completing/deleting the record) must not be
        // silently reverted back to IN_PROGRESS.
        await connection.execute(`
            UPDATE \`maintenances\` SET status = 'IN_PROGRESS', updatedAt = NOW()
            WHERE id IN (${ids.map(() => '?').join(',')}) AND status = 'SCHEDULED'
        `, ids);

        if (startableVehicleIds.length > 0) {
            await connection.execute(`
                UPDATE \`vehicles\` SET status = 'UNDER_MAINTENANCE', updatedAt = NOW()
                WHERE id IN (${startableVehicleIds.map(() => '?').join(',')})
            `, startableVehicleIds);
        }
    });

    return {
        started: startable.length,
        updatedMaintenances: startable.map((m) => m.maintenanceCode).filter(Boolean),
        skippedConflicted: skipped.map((m) => m.maintenanceCode).filter(Boolean),
    };
}

module.exports = {
    autoStartDueMaintenances,
};
