import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { differenceInDays } from "date-fns";
import { parsePaging } from "@/app/lib/paging";

export async function GET(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const hasPermission = await verifySessionPermission(session, "Reports", "View");
        if (!hasPermission) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const { searchParams } = new URL(request.url);
        const { page, perPage } = parsePaging(searchParams, { defaultPerPage: 50, maxPerPage: 200 });
        const vehicleId = searchParams.get("vehicleId");
        const dateFrom = searchParams.get("dateFrom");
        const dateTo = searchParams.get("dateTo");
        const offset = (page - 1) * perPage;

        const parseLocalDate = (dateStr) => {
            const [y, m, d] = dateStr.split("-").map(Number);
            return new Date(y, m - 1, d);
        };

        // No date filter means "all time" — only bound the query by whichever side was given.
        const rawDateFrom = dateFrom ? dateFrom.substring(0, 10) : null;
        const rawDateTo = dateTo ? dateTo.substring(0, 10) : null;
        const dtlDateParams = [];
        let dtlDateWhere = "";
        if (rawDateFrom) { dtlDateWhere += " AND date >= ?"; dtlDateParams.push(`${rawDateFrom} 00:00:00`); }
        if (rawDateTo) { dtlDateWhere += " AND date <= ?"; dtlDateParams.push(`${rawDateTo} 23:59:59.999`); }

        let whereClause = "WHERE 1=1";
        const params = [];
        if (vehicleId) {
            whereClause += " AND v.id = ?";
            params.push(parseInt(vehicleId));
        }

        const [vehicles] = await dbTenant(`
            SELECT v.*, vt.name as vehicleType_name
            FROM \`vehicles\` v
            LEFT JOIN \`vehicle_types\` vt ON vt.id = v.typeId
            ${whereClause}
            ORDER BY v.id ASC
            LIMIT ${Number(perPage)} OFFSET ${Number(offset)}
        `, params);

        const [[{ total }]] = await dbTenant(`SELECT COUNT(*) as total FROM \`vehicles\` v ${whereClause}`, params);

        const vehicleIds = (vehicles || []).map(v => v.id);
        let dtlStats = {};
        if (vehicleIds.length > 0) {
            const placeholders = vehicleIds.map(() => "?").join(",");
            const [dtlRows] = await dbTenant(`
                SELECT vehicleId,
                       COUNT(DISTINCT date) as assignedDays,
                       SUM(workedHours) as workedHours,
                       MIN(date) as firstDate,
                       MAX(date) as lastDate
                FROM \`daily_time_logs\`
                WHERE vehicleId IN (${placeholders})
                  AND blockType = 'VEHICLE'
                  ${dtlDateWhere}
                GROUP BY vehicleId
            `, [...vehicleIds, ...dtlDateParams]);
            for (const row of dtlRows) {
                dtlStats[row.vehicleId] = row;
            }
        }

        const vehicleUtilization = (vehicles || []).map(v => {
            const stats = dtlStats[v.id] || {};
            const occupied = Number(stats.assignedDays) || 0;

            // Period length for the % denominator: the requested date bound when given,
            // otherwise fall back to this vehicle's own actual first/last logged date
            // (i.e. utilization across the span of data actually on record for it).
            const effectiveFrom = rawDateFrom || (stats.firstDate ? String(stats.firstDate).substring(0, 10) : null);
            const effectiveTo = rawDateTo || (stats.lastDate ? String(stats.lastDate).substring(0, 10) : null);
            const periodDays = effectiveFrom && effectiveTo
                ? differenceInDays(parseLocalDate(effectiveTo), parseLocalDate(effectiveFrom)) + 1
                : 0;
            const utilizationPercent = periodDays > 0 ? (occupied / periodDays) * 100 : 0;

            return {
                vehicleCode: v.vehicleCode,
                vehicleType: v.vehicleType_name,
                assignedDays: occupied,
                workedHours: Number(stats.workedHours) || 0,
                utilizationPercent: utilizationPercent.toFixed(2),
                status: v.status,
            };
        });

        return NextResponse.json({
            vehicles: vehicleUtilization,
            total,
            page,
            perPage,
            totalPages: Math.ceil(total / perPage),
        });
    } catch (error) {
        console.error("Error fetching vehicle utilization report:", error);
        return NextResponse.json({ message: "Error fetching report data" }, { status: 500 });
    }
}
