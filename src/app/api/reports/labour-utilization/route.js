import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { differenceInDays } from "date-fns";
import { getLabourSettingsStrict } from "@/app/lib/labour-mode";
import { parsePaging } from "@/app/lib/paging";

export async function GET(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const hasPermission = await verifySessionPermission(session, "Reports", "View");
        if (!hasPermission) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const { labourMode } = await getLabourSettingsStrict();
        if (labourMode !== "PERSON") {
            return NextResponse.json({ message: "Labour Utilization is available in Labour Person mode only", unavailable: true }, { status: 409 });
        }

        const { searchParams } = new URL(request.url);
        const { page, perPage } = parsePaging(searchParams, { defaultPerPage: 50, maxPerPage: 200 });
        const labourId = searchParams.get("labourId");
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

        let whereClause = "WHERE o.labourMode = 'PERSON'";
        const params = [];
        if (labourId) {
            whereClause += " AND o.id = ?";
            params.push(parseInt(labourId));
        }

        const [labourers] = await dbTenant(`
            SELECT o.id, o.labourType FROM \`labours\` o
            ${whereClause}
            ORDER BY o.id ASC
            LIMIT ${Number(perPage)} OFFSET ${Number(offset)}
        `, params);

        const [[{ total }]] = await dbTenant(`SELECT COUNT(*) as total FROM \`labours\` o ${whereClause}`, params);

        const labourIds = (labourers || []).map(o => o.id);
        let labStats = {};
        if (labourIds.length > 0) {
            const placeholders = labourIds.map(() => "?").join(",");
            const [dtlRows] = await dbTenant(`
                SELECT labourTypeId AS labourId,
                       COUNT(DISTINCT date) as assignedDays,
                       SUM(workedHours) as workedHours,
                       MIN(date) as firstDate,
                       MAX(date) as lastDate
                FROM \`daily_time_logs\`
                WHERE labourTypeId IN (${placeholders}) AND blockType = 'LABOUR' AND labourMode = 'PERSON' ${dtlDateWhere}
                GROUP BY labourTypeId
            `, [...labourIds, ...dtlDateParams]);
            for (const row of dtlRows) {
                labStats[row.labourId] = row;
            }
        }

        const labourUtilization = (labourers || []).map(o => {
            const stats = labStats[o.id] || {};
            const occupied = Number(stats.assignedDays) || 0;

            // Period length for the % denominator: the requested date bound when given,
            // otherwise fall back to this labourer's own actual first/last logged date
            // (i.e. utilization across the span of data actually on record for them).
            const effectiveFrom = rawDateFrom || (stats.firstDate ? String(stats.firstDate).substring(0, 10) : null);
            const effectiveTo = rawDateTo || (stats.lastDate ? String(stats.lastDate).substring(0, 10) : null);
            const periodDays = effectiveFrom && effectiveTo
                ? differenceInDays(parseLocalDate(effectiveTo), parseLocalDate(effectiveFrom)) + 1
                : 0;

            return {
                labourName: o.labourType,
                assignedDays: occupied,
                workedHours: Number(stats.workedHours) || 0,
                utilizationPercent: periodDays > 0 ? ((occupied / periodDays) * 100).toFixed(2) : "0.00",
            };
        });

        return NextResponse.json({
            labourers: labourUtilization,
            total,
            page,
            perPage,
            totalPages: Math.ceil(total / perPage),
        });
    } catch (error) {
        console.error("Error fetching labourer utilization report:", error);
        return NextResponse.json({ message: "Error fetching report data" }, { status: 500 });
    }
}
