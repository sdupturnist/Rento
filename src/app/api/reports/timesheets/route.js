import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { resolveReportWindow } from "@/app/lib/report-window";
import { ensureTimesheetLineColumns } from "@/app/lib/timesheet-line-columns";
import { sumUnpairedLineHours } from "@/app/lib/timesheet-helpers";

export async function GET(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const hasPermission = await verifySessionPermission(session, "Reports", "View");
        if (!hasPermission) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const { searchParams } = new URL(request.url);
        const page = parseInt(searchParams.get("page") || "1") || 1;
        const perPage = parseInt(searchParams.get("perPage") || "50") || 50;
        const customerId = searchParams.get("customerId");
        const projectId = searchParams.get("projectId");
        const status = searchParams.get("status");
        const month = searchParams.get("month");
        const year = searchParams.get("year");
        const dateFrom = searchParams.get("dateFrom");
        const dateTo = searchParams.get("dateTo");
        const offset = (page - 1) * perPage;

        let whereClause = "WHERE 1=1";
        const params = [];

        if (customerId) {
            whereClause += " AND t.customerId = ?";
            params.push(parseInt(customerId));
        }
        if (projectId) {
            whereClause += " AND t.projectId = ?";
            params.push(parseInt(projectId));
        }
        if (status === "INVOICED") {
            whereClause += " AND t.status = 'INVOICED'";
        } else if (status === "APPROVED") {
            whereClause += " AND t.approvedAt IS NOT NULL AND t.status != 'INVOICED'";
        } else if (status === "EXPORTED") {
            whereClause += " AND t.status = 'EXPORTED' AND t.approvedAt IS NULL";
        } else if (status === "DRAFT") {
            whereClause += " AND t.status = 'DRAFT' AND t.approvedAt IS NULL";
        } else if (status === "NON_INVOICED") {
            whereClause += " AND t.status != 'INVOICED'";
        }

        // A timesheet's periodStart/periodEnd range can span multiple calendar months, so a
        // month/year and/or dateFrom/dateTo filter selects timesheets by range overlap — and the
        // hours/vehicle/operator figures below are then limited to the lines dated inside the same
        // window, so a timesheet that straddles two months is not counted in full in both.
        const { from: windowFrom, to: windowTo } = resolveReportWindow({ month, year, dateFrom, dateTo });
        if (windowFrom) {
            whereClause += " AND t.periodEnd >= ?";
            params.push(`${windowFrom} 00:00:00`);
        }
        if (windowTo) {
            whereClause += " AND t.periodStart <= ?";
            params.push(`${windowTo} 23:59:59.999`);
        }

        const [timesheets] = await dbTenant(`
            SELECT t.*, c.companyName as customer_companyName, p.name as project_name
            FROM \`timesheets\` t
            LEFT JOIN \`customers\` c ON c.id = t.customerId
            LEFT JOIN \`projects\` p ON p.id = t.projectId
            ${whereClause}
            ORDER BY t.createdAt DESC
            LIMIT ${Number(perPage)} OFFSET ${Number(offset)}
        `, params);

        const [[{ total }]] = await dbTenant(`SELECT COUNT(*) as total FROM \`timesheets\` t ${whereClause}`, params);

        const timesheetIds = (timesheets || []).map(ts => ts.id);
        let lineStats = {};
        if (timesheetIds.length > 0) {
            await ensureTimesheetLineColumns(); // assignmentBlockId is a lazily-added column
            const placeholders = timesheetIds.map(() => "?").join(",");
            let lineWhere = "";
            const lineParams = [...timesheetIds];
            if (windowFrom) { lineWhere += " AND date >= ?"; lineParams.push(`${windowFrom} 00:00:00`); }
            if (windowTo) { lineWhere += " AND date <= ?"; lineParams.push(`${windowTo} 23:59:59.999`); }
            const [lineRows] = await dbTenant(
                `SELECT timesheetId, date, assignmentBlockId, vehicleId, operatorId, labourTypeId, labourMode, blockType, totalHours FROM \`timesheet_lines\` WHERE timesheetId IN (${placeholders})${lineWhere}`,
                lineParams
            );
            const linesByTimesheet = {};
            for (const l of lineRows) {
                (linesByTimesheet[l.timesheetId] ||= []).push(l);
                if (!lineStats[l.timesheetId]) lineStats[l.timesheetId] = { vehicles: new Set(), operators: new Set(), labourers: new Set(), hours: 0 };
                if (l.vehicleId) lineStats[l.timesheetId].vehicles.add(l.vehicleId);
                if (l.operatorId) lineStats[l.timesheetId].operators.add(l.operatorId);
                // Person-mode labourers are counted per person, like operators (the line's own labourMode snapshot).
                if (l.blockType === "LABOUR" && l.labourMode === "PERSON" && l.labourTypeId) lineStats[l.timesheetId].labourers.add(l.labourTypeId);
            }
            // Hours: a vehicle line paired with its riding operator's line counts once (same rule as the PDF/e-mail).
            for (const [tsId, tsLines] of Object.entries(linesByTimesheet)) {
                lineStats[tsId].hours = sumUnpairedLineHours(tsLines);
            }
        }

        const formattedTimesheets = (timesheets || []).map(ts => ({
            ...ts,
            customer: { companyName: ts.customer_companyName },
            project: { name: ts.project_name },
            totalVehicles: lineStats[ts.id]?.vehicles.size ?? 0,
            totalOperators: lineStats[ts.id]?.operators.size ?? 0,
            totalLabourers: lineStats[ts.id]?.labourers.size ?? 0,
            totalWorkedHours: lineStats[ts.id]?.hours ?? 0,
            periodFiltered: !!(windowFrom || windowTo),
        }));

        return NextResponse.json({
            timesheets: formattedTimesheets,
            total,
            page,
            perPage,
            totalPages: Math.ceil(total / perPage),
        });
    } catch (error) {
        console.error("Error fetching timesheets report:", error);
        return NextResponse.json({ message: "Error fetching report data" }, { status: 500 });
    }
}
