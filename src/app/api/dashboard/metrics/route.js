import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";

export async function GET() {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await verifySessionPermission(session, "Dashboard", "View");
    if (!canView)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    try {
        const today = new Date();
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);

        const endOfToday = new Date();
        endOfToday.setHours(23, 59, 59, 999);

        const thirtyDaysFromNow = new Date();
        thirtyDaysFromNow.setDate(today.getDate() + 30);
        thirtyDaysFromNow.setHours(23, 59, 59, 999);

        const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
        const endOfMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0);
        endOfMonth.setHours(23, 59, 59, 999);

        // Formats a date to local MySQL standard datetime string, avoiding timezone/UTC distortions
        const fmt = (d) => {
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, "0");
            const day = String(d.getDate()).padStart(2, "0");
            const h = String(d.getHours()).padStart(2, "0");
            const min = String(d.getMinutes()).padStart(2, "0");
            const sec = String(d.getSeconds()).padStart(2, "0");
            return `${y}-${m}-${day} ${h}:${min}:${sec}`;
        };

        const sevenDaysFromNow = new Date();
        sevenDaysFromNow.setDate(today.getDate() + 7);
        sevenDaysFromNow.setHours(23, 59, 59, 999);

        const [
            [availableVehiclesRows],
            [activeAssignmentsRows],
            [pendingTimesheetsRows],
            [vehiclesWithAssignmentsRows],
            [revenueThisMonthRows],
            [assignmentsEndingSoonRows],
            [revenueByCustomerRows],
        ] = await Promise.all([
            // Available vehicles (no active/future assignment block, strictly ACTIVE/healthy)
            dbTenant(
                `SELECT COUNT(*) as cnt FROM \`vehicles\` v
                 WHERE v.status = 'ACTIVE'
                 AND (v.registrationExpiry IS NULL OR v.registrationExpiry >= ?)
                 AND NOT EXISTS (
                     SELECT 1 FROM \`assignment_blocks\` ab
                     JOIN \`assignments\` a ON a.id = ab.assignmentId
                     WHERE ab.vehicleId = v.id
                     AND ab.status != 'STOPPED'
                     AND a.status = 'ACTIVE'
                     AND ab.startDate <= ? AND ab.endDate >= ?
                 )`,
                [fmt(today), fmt(thirtyDaysFromNow), fmt(startOfDay)]
             ),

            // Active assignments (currently running)
            dbTenant(
                `SELECT COUNT(*) as cnt FROM \`assignments\`
                 WHERE status = 'ACTIVE' AND startDate <= ? AND endDate >= ?`,
                [fmt(endOfToday), fmt(startOfDay)]
            ),

            // Pending (unapproved) timesheets
            dbTenant(`SELECT COUNT(*) as cnt FROM \`timesheets\` WHERE status IN ('DRAFT', 'EXPORTED') AND approvedAt IS NULL`, []),

            // Vehicles with assignments (for utilization graph + snapshot)
            dbTenant(
                `SELECT v.id, v.vehicleCode, v.status, v.registrationExpiry,
                        vt.name as vehicleTypeName,
                        ab.id as blockId, ab.startDate, ab.endDate,
                        a.id as assignmentId,
                        a.isInternal,
                        c.companyName as customerName,
                        p.name as projectName
                 FROM \`vehicles\` v
                 LEFT JOIN \`vehicle_types\` vt ON vt.id = v.typeId
                 LEFT JOIN \`assignment_blocks\` ab ON ab.vehicleId = v.id AND ab.status != 'STOPPED' AND ab.endDate >= ?
                    AND EXISTS (SELECT 1 FROM \`assignments\` a2 WHERE a2.id = ab.assignmentId AND a2.status = 'ACTIVE')
                 LEFT JOIN \`assignments\` a ON a.id = ab.assignmentId AND a.status = 'ACTIVE'
                 LEFT JOIN \`customers\` c ON c.id = a.customerId
                 LEFT JOIN \`projects\` p ON p.id = a.projectId
                 WHERE v.status IN ('ACTIVE','UNDER_MAINTENANCE','EXPIRED_REGISTRATION')
                 ORDER BY ab.startDate ASC, v.id ASC
                 LIMIT 5000`,
                [fmt(startOfDay)]
            ),

            // Revenue this month (issued invoices only: DRAFT and CANCELLED excluded, same as the VAT report)
            dbTenant(
                `SELECT COALESCE(SUM(grandTotal), 0) as total FROM \`invoices\`
                 WHERE status NOT IN ('DRAFT', 'CANCELLED') AND \`date\` >= ? AND \`date\` <= ?`,
                [fmt(startOfMonth), fmt(endOfMonth)]
            ),

            // Assignments ending within 7 days
            dbTenant(
                `SELECT a.id, a.assignmentCode, a.endDate, a.isInternal,
                        c.companyName as customerName, p.name as projectName
                 FROM \`assignments\` a
                 LEFT JOIN \`customers\` c ON c.id = a.customerId
                 LEFT JOIN \`projects\` p ON p.id = a.projectId
                 WHERE a.status = 'ACTIVE' AND a.endDate >= ? AND a.endDate <= ?
                 ORDER BY a.endDate ASC
                 LIMIT 20`,
                [fmt(startOfDay), fmt(sevenDaysFromNow)]
            ),

            // Revenue by customer this month
            dbTenant(
                `SELECT c.companyName, COALESCE(SUM(i.grandTotal), 0) as total
                 FROM \`invoices\` i
                 LEFT JOIN \`customers\` c ON c.id = i.customerId
                 WHERE i.status NOT IN ('DRAFT', 'CANCELLED') AND i.\`date\` >= ? AND i.\`date\` <= ?
                 AND i.customerId IS NOT NULL
                 GROUP BY i.customerId, c.companyName
                 ORDER BY total DESC
                 LIMIT 8`,
                [fmt(startOfMonth), fmt(endOfMonth)]
            ),
        ]);

        const availableVehicles = availableVehiclesRows?.[0]?.cnt ?? 0;
        const activeAssignments = activeAssignmentsRows?.[0]?.cnt ?? 0;
        const pendingTimesheets = pendingTimesheetsRows?.[0]?.cnt ?? 0;
        const revenueThisMonth = Number(revenueThisMonthRows?.[0]?.total ?? 0);
        const assignmentsEndingSoon = (assignmentsEndingSoonRows || []).map((a) => ({
            id: a.id,
            assignmentCode: a.assignmentCode,
            endDate: a.endDate,
            isInternal: a.isInternal,
            customerName: a.customerName,
            projectName: a.projectName,
            daysRemaining: Math.ceil((new Date(a.endDate).getTime() - today.getTime()) / (1000 * 60 * 60 * 24)),
        }));
        const revenueByCustomer = (revenueByCustomerRows || []).map((r) => ({
            customerName: r.companyName || "Unknown",
            total: Number(r.total),
        }));

        // Process utilization graph — deduplicate by vehicle, take nearest block
        const seen = new Set();
        const uniqueVehicles = [];
        for (const row of (vehiclesWithAssignmentsRows || [])) {
            if (!seen.has(row.id)) {
                seen.add(row.id);
                uniqueVehicles.push(row);
            }
        }

        const vehicleUtilization = uniqueVehicles.map((v) => {
            if (!v.blockId) return null;
            const start = new Date(v.startDate) < today ? today : new Date(v.startDate);
            const end = new Date(v.endDate) > thirtyDaysFromNow ? thirtyDaysFromNow : new Date(v.endDate);
            const daysAssigned = end > start
                ? Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24))
                : 0;
            return { vehicleCode: v.vehicleCode, daysAssigned };
        }).filter((v) => v && v.daysAssigned > 0).sort((a, b) => b.daysAssigned - a.daysAssigned).slice(0, 10);

        const snapshotData = uniqueVehicles
            .map((v) => {
                const start = v.startDate ? new Date(v.startDate) : null;
                const end = v.endDate ? new Date(v.endDate) : null;
                
                // Vehicle is currently assigned if the block covers today
                const isCurrentlyAssigned = v.blockId && start && end && start <= today && end >= startOfDay;
                
                const daysRemaining = isCurrentlyAssigned && end 
                    ? Math.ceil((end.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)) 
                    : undefined;
                return {
                    id: v.id,
                    vehicleCode: v.vehicleCode,
                    type: v.vehicleTypeName || "-",
                    // Same derived status the vehicles list shows for an expired registration.
                    status: v.registrationExpiry && new Date(v.registrationExpiry) < today ? "EXPIRED_REGISTRATION" : v.status,
                    assignment: isCurrentlyAssigned ? {
                        customerName: v.customerName,
                        projectName: v.projectName || "-",
                        startDate: v.startDate,
                        endDate: v.endDate,
                        isInternal: v.isInternal ?? 0,
                    } : null,
                    daysRemaining,
                };
            });


        return NextResponse.json({
            status: "success",
            data: {
                kpis: {
                    availableVehicles,
                    activeAssignments,
                    pendingTimesheets,
                    revenueThisMonth,
                    endingSoonCount: assignmentsEndingSoon.length,
                },
                graphs: { vehicleUtilization, revenueByCustomer },
                snapshot: snapshotData,
                assignmentsEndingSoon,
            },
        });
    } catch (error) {
        console.error("Dashboard Error:", error);
        return NextResponse.json({ message: "Error loading metrics" }, { status: 500 });
    }
}
