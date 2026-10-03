import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { hasAnyPermission } from "@/app/lib/permissions";
import { operatorLiveSql } from "@/app/lib/availability";

function generateDateSet(startDate, endDate) {
    const set = new Set();
    
    // Parse start date safely to local midnight
    let cur;
    if (startDate instanceof Date) {
        cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate(), 0, 0, 0, 0);
    } else {
        const [y, m, d] = String(startDate).split('T')[0].split('-').map(Number);
        cur = new Date(y, m - 1, d, 0, 0, 0, 0);
    }

    // Parse end date safely to local midnight
    let end;
    if (endDate instanceof Date) {
        end = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(), 0, 0, 0, 0);
    } else {
        const [y, m, d] = String(endDate).split('T')[0].split('-').map(Number);
        end = new Date(y, m - 1, d, 0, 0, 0, 0);
    }

    while (cur <= end) {
        const yyyy = cur.getFullYear();
        const mm = String(cur.getMonth() + 1).padStart(2, '0');
        const dd = String(cur.getDate()).padStart(2, '0');
        set.add(`${yyyy}-${mm}-${dd}`);
        cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
    }
    return set;
}

export async function GET(request) {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    // Lists vehicles/operators/labour with rates for the assignment form: needs any Assignment
    // permission (View/Add/Edit - same set the Assignment pages and form are reachable with).
    if (!(await hasAnyPermission(session, [
        ["Assignment", "View"], ["Assignment", "List View"], ["Assignment", "Add"], ["Assignment", "Edit"],
    ]))) {
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const excludeAssignmentId = searchParams.get("excludeAssignmentId");

    if (!startDate || !endDate) {
        return NextResponse.json({ message: "startDate and endDate required" }, { status: 400 });
    }

    try {
        // Includes weekends — conservative: if any overlap exists, resource is marked busy
        const proposedDates = generateDateSet(new Date(startDate), new Date(endDate));
        const proposedArr = [...proposedDates];

        const excludeClause = excludeAssignmentId ? "AND a.id != ?" : "";
        const params = excludeAssignmentId ? [excludeAssignmentId] : [];

        const [vBlocks] = await dbTenant(`
            SELECT b.vehicleId, b.startDate, b.endDate, b.includeWeekendsForAutoLogs
            FROM \`assignment_blocks\` b
            JOIN \`assignments\` a ON a.id = b.assignmentId
            WHERE b.vehicleId IS NOT NULL AND b.status != 'STOPPED'
              AND a.status IN ('ACTIVE', 'DRAFT')
              ${excludeClause}
        `, params);

        const [oBlocks] = await dbTenant(`
            SELECT b.operatorId, b.startDate, b.endDate, b.includeWeekendsForAutoLogs
            FROM \`assignment_blocks\` b
            JOIN \`assignments\` a ON a.id = b.assignmentId
            WHERE b.operatorId IS NOT NULL AND b.status != 'STOPPED'
              AND a.status IN ('ACTIVE', 'DRAFT')
              AND ${operatorLiveSql()}
              ${excludeClause}
        `, params);

        // PERSON-mode labour is a single bookable resource, so it gets a busy hint like operators.
        const [lBlocks] = await dbTenant(`
            SELECT b.labourTypeId, b.startDate, b.endDate, b.includeWeekendsForAutoLogs
            FROM \`assignment_blocks\` b
            JOIN \`assignments\` a ON a.id = b.assignmentId
            JOIN \`labours\` l ON l.id = b.labourTypeId
            WHERE b.blockType = 'LABOUR' AND b.labourTypeId IS NOT NULL AND l.labourMode = 'PERSON'
              AND b.status != 'STOPPED'
              AND a.status IN ('ACTIVE', 'DRAFT')
              ${excludeClause}
        `, params);

        const busyVehicleIds = new Set();
        for (const block of vBlocks || []) {
            const blockDates = generateDateSet(new Date(block.startDate), new Date(block.endDate));
            if (proposedArr.some(d => blockDates.has(d))) {
                busyVehicleIds.add(block.vehicleId);
            }
        }

        const busyOperatorIds = new Set();
        for (const block of oBlocks || []) {
            const blockDates = generateDateSet(new Date(block.startDate), new Date(block.endDate));
            if (proposedArr.some(d => blockDates.has(d))) {
                busyOperatorIds.add(block.operatorId);
            }
        }

        const busyLabourIds = new Set();
        for (const block of lBlocks || []) {
            const blockDates = generateDateSet(new Date(block.startDate), new Date(block.endDate));
            if (proposedArr.some(d => blockDates.has(d))) {
                busyLabourIds.add(block.labourTypeId);
            }
        }

        return NextResponse.json({
            busyLabourIds: [...busyLabourIds],
            busyVehicleIds: [...busyVehicleIds],
            busyOperatorIds: [...busyOperatorIds],
        });
    } catch (error) {
        console.error("Error fetching available resources:", error);
        return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
    }
}
