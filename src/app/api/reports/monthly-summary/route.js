import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { ensureDailyTimeLogColumns } from "@/app/lib/daily-time-log-columns";

export async function GET(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const hasPermission = await verifySessionPermission(session, "Reports", "View");
        if (!hasPermission) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        await ensureDailyTimeLogColumns();

        const { searchParams } = new URL(request.url);
        const year = searchParams.get("year");
        const customerId = searchParams.get("customerId");
        const projectId = searchParams.get("projectId");
        const isInternal = searchParams.get("isInternal");

        let whereClause = "WHERE 1=1";
        const params = [];

        if (year) {
            whereClause += " AND YEAR(d.date) = ?";
            params.push(parseInt(year));
        }
        if (customerId) { whereClause += " AND d.customerId = ?"; params.push(parseInt(customerId)); }
        if (projectId) { whereClause += " AND d.projectId = ?"; params.push(parseInt(projectId)); }
        if (isInternal === "true") { whereClause += " AND d.isInternal = 1"; }
        else if (isInternal === "false") { whereClause += " AND d.isInternal = 0"; }

        const [rows] = await dbTenant(`
            SELECT
                DATE_FORMAT(d.date, '%Y-%m') as monthKey,
                DATE_FORMAT(d.date, '%b %Y') as monthLabel,
                SUM(COALESCE(d.regularHours, 0)) as regularHours,
                -- operatorOvertimeHours/operatorHolidayHours hold a riding operator's real OT/holiday
                -- on a VEHICLE block (whose own regularHours/overtimeHours stay flat by design — a
                -- vehicle has no overtime); add them in so operator OT/holiday isn't invisible here.
                SUM(COALESCE(d.overtimeHours, 0) + COALESCE(d.operatorOvertimeHours, 0)) as overtimeHours,
                SUM(COALESCE(d.holidayHours, 0) + COALESCE(d.operatorHolidayHours, 0)) as holidayHours,
                SUM(COALESCE(d.workedHours, 0)) as totalHours,
                COUNT(DISTINCT CASE WHEN d.blockType = 'VEHICLE' THEN d.vehicleId END) as vehicleCount,
                COUNT(DISTINCT CASE WHEN d.blockType IN ('VEHICLE', 'OPERATOR') AND d.operatorId IS NOT NULL THEN d.operatorId END) as operatorCount,
                SUM(CASE WHEN d.blockType = 'MATERIAL' THEN COALESCE(d.quantity, 0) ELSE 0 END) as materialQty,
                SUM(CASE WHEN d.blockType = 'LABOUR' AND (d.labourMode IS NULL OR d.labourMode <> 'PERSON') THEN COALESCE(d.quantity, 0) ELSE 0 END) as labourQty,
                -- Person-mode labourers: distinct heads (their hours already sit in the hour totals above).
                COUNT(DISTINCT CASE WHEN d.blockType = 'LABOUR' AND d.labourMode = 'PERSON' THEN d.labourTypeId END) as labourPersonCount,
                COUNT(DISTINCT d.assignmentId) as assignmentCount,
                COUNT(DISTINCT CASE WHEN d.isInternal = 0 THEN d.customerId END) as customerCount
            FROM \`daily_time_logs\` d
            ${whereClause}
            GROUP BY DATE_FORMAT(d.date, '%Y-%m'), DATE_FORMAT(d.date, '%b %Y')
            ORDER BY monthKey DESC
        `, params);

        return NextResponse.json({
            rows: (rows || []).map(r => ({
                ...r,
                regularHours: Number(r.regularHours || 0),
                overtimeHours: Number(r.overtimeHours || 0),
                holidayHours: Number(r.holidayHours || 0),
                totalHours: Number(r.totalHours || 0),
                materialQty: Number(r.materialQty || 0),
                labourQty: Number(r.labourQty || 0),
                labourPersonCount: Number(r.labourPersonCount || 0),
            })),
        });
    } catch (error) {
        console.error("Error fetching monthly summary report:", error);
        return NextResponse.json({ message: "Error fetching report data" }, { status: 500 });
    }
}
