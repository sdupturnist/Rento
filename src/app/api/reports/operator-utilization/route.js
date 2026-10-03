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
        const operatorId = searchParams.get("operatorId");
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
        if (operatorId) {
            whereClause += " AND o.id = ?";
            params.push(parseInt(operatorId));
        }

        const [operators] = await dbTenant(`
            SELECT o.* FROM \`operators\` o
            ${whereClause}
            ORDER BY o.id ASC
            LIMIT ${Number(perPage)} OFFSET ${Number(offset)}
        `, params);

        const [[{ total }]] = await dbTenant(`SELECT COUNT(*) as total FROM \`operators\` o ${whereClause}`, params);

        const operatorIds = (operators || []).map(o => o.id);
        let opStats = {};
        if (operatorIds.length > 0) {
            const placeholders = operatorIds.map(() => "?").join(",");
            const [dtlRows] = await dbTenant(`
                SELECT operatorId,
                       COUNT(DISTINCT date) as assignedDays,
                       SUM(workedHours) as workedHours,
                       MIN(date) as firstDate,
                       MAX(date) as lastDate
                FROM \`daily_time_logs\`
                WHERE operatorId IN (${placeholders}) ${dtlDateWhere}
                GROUP BY operatorId
            `, [...operatorIds, ...dtlDateParams]);
            for (const row of dtlRows) {
                opStats[row.operatorId] = row;
            }
        }

        const operatorUtilization = (operators || []).map(o => {
            const stats = opStats[o.id] || {};
            const occupied = Number(stats.assignedDays) || 0;

            // Period length for the % denominator: the requested date bound when given,
            // otherwise fall back to this operator's own actual first/last logged date
            // (i.e. utilization across the span of data actually on record for them).
            const effectiveFrom = rawDateFrom || (stats.firstDate ? String(stats.firstDate).substring(0, 10) : null);
            const effectiveTo = rawDateTo || (stats.lastDate ? String(stats.lastDate).substring(0, 10) : null);
            const periodDays = effectiveFrom && effectiveTo
                ? differenceInDays(parseLocalDate(effectiveTo), parseLocalDate(effectiveFrom)) + 1
                : 0;

            return {
                operatorName: o.name,
                assignedDays: occupied,
                workedHours: Number(stats.workedHours) || 0,
                utilizationPercent: periodDays > 0 ? ((occupied / periodDays) * 100).toFixed(2) : "0.00",
            };
        });

        return NextResponse.json({
            operators: operatorUtilization,
            total,
            page,
            perPage,
            totalPages: Math.ceil(total / perPage),
        });
    } catch (error) {
        console.error("Error fetching operator utilization report:", error);
        return NextResponse.json({ message: "Error fetching report data" }, { status: 500 });
    }
}
