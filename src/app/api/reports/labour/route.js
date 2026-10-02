import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";

export async function GET(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const hasPermission = await verifySessionPermission(session, "Reports", "View");
        if (!hasPermission) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const { searchParams } = new URL(request.url);
        const dateFrom = searchParams.get("dateFrom");
        const dateTo = searchParams.get("dateTo");
        const customerId = searchParams.get("customerId");
        const projectId = searchParams.get("projectId");
        const labourTypeId = searchParams.get("labourTypeId");

        let whereClause = "WHERE d.blockType = 'LABOUR'";
        // Decided from the log's own snapshot, never the live setting: quantity logs (and legacy
        // logs with no snapshot) feed the deployment table, person logs feed the hours table.
        const params = [];

        if (dateFrom) { whereClause += " AND d.date >= ?"; params.push(`${dateFrom.substring(0, 10)} 00:00:00`); }
        if (dateTo) { whereClause += " AND d.date <= ?"; params.push(`${dateTo.substring(0, 10)} 23:59:59.999`); }
        if (customerId) { whereClause += " AND d.customerId = ?"; params.push(parseInt(customerId)); }
        if (projectId) { whereClause += " AND d.projectId = ?"; params.push(parseInt(projectId)); }
        if (labourTypeId) { whereClause += " AND d.labourTypeId = ?"; params.push(parseInt(labourTypeId)); }

        const [rows] = await dbTenant(`
            SELECT
                lab.id as labourTypeId,
                lab.labourType as labourTypeName,
                c.companyName,
                p.name as projectName,
                SUM(d.quantity) as totalQuantity,
                COUNT(DISTINCT d.date) as deployedDays,
                MIN(d.date) as firstDate,
                MAX(d.date) as lastDate
            FROM \`daily_time_logs\` d
            LEFT JOIN \`labours\` lab ON lab.id = d.labourTypeId
            LEFT JOIN \`customers\` c ON c.id = d.customerId
            LEFT JOIN \`projects\` p ON p.id = d.projectId
            ${whereClause} AND (d.labourMode IS NULL OR d.labourMode <> 'PERSON')
            GROUP BY lab.id, lab.labourType, d.customerId, c.companyName, d.projectId, p.name
            ORDER BY lab.labourType ASC, c.companyName ASC
        `, params);

        // Person-mode labour: hours by person, priced exactly like operators
        // (reg*rate + ot*rate*otMult + hol*rate*holMult). The regular/OT/holiday split was stamped
        // on each log at generation time (with the OT switch already applied), so it is summed as-is.
        const [[cs]] = await dbTenant("SELECT overtimeMultiplier, holidayMultiplier FROM `company_settings` LIMIT 1");
        const otMult = Number(cs?.overtimeMultiplier || 1.5);
        const holMult = Number(cs?.holidayMultiplier || 2.0);
        const [personRaw] = await dbTenant(`
            SELECT
                lab.id as labourId,
                lab.labourCode,
                lab.labourType as labourName,
                c.companyName,
                p.name as projectName,
                COUNT(DISTINCT d.date) as deployedDays,
                SUM(d.workedHours) as totalHours,
                SUM(d.regularHours) as regularHours,
                SUM(d.overtimeHours) as overtimeHours,
                SUM(d.holidayHours) as holidayHours,
                SUM(d.regularHours * COALESCE(d.rateSnapshot, lab.hourlyRate, 0)
                    + d.overtimeHours * COALESCE(d.rateSnapshot, lab.hourlyRate, 0) * ?
                    + d.holidayHours * COALESCE(d.rateSnapshot, lab.hourlyRate, 0) * ?) as estimatedCost,
                MIN(d.date) as firstDate,
                MAX(d.date) as lastDate
            FROM \`daily_time_logs\` d
            LEFT JOIN \`labours\` lab ON lab.id = d.labourTypeId
            LEFT JOIN \`customers\` c ON c.id = d.customerId
            LEFT JOIN \`projects\` p ON p.id = d.projectId
            ${whereClause} AND d.labourMode = 'PERSON'
            GROUP BY lab.id, lab.labourCode, lab.labourType, d.customerId, c.companyName, d.projectId, p.name
            ORDER BY lab.labourType ASC, c.companyName ASC
        `, [otMult, holMult, ...params]);
        const personRows = (personRaw || []).map((r) => ({
            ...r,
            totalHours: Number(r.totalHours || 0),
            regularHours: Number(r.regularHours || 0),
            overtimeHours: Number(r.overtimeHours || 0),
            holidayHours: Number(r.holidayHours || 0),
            estimatedCost: Math.round(Number(r.estimatedCost || 0) * 100) / 100,
        }));

        return NextResponse.json({ rows: rows || [], personRows });
    } catch (error) {
        console.error("Error fetching labour report:", error);
        return NextResponse.json({ message: "Error fetching report data" }, { status: 500 });
    }
}
