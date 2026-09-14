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
        const operatorId = searchParams.get("operatorId");
        const dateFromParam = searchParams.get("dateFrom");
        const dateToParam = searchParams.get("dateTo");
        const isDaily = searchParams.get("reportType") === "daily";

        if (!operatorId) {
            return NextResponse.json({ message: "operatorId is required" }, { status: 400 });
        }
        const opId = parseInt(operatorId);

        // No date filter means "all time" — only apply a WHERE clause when a bound is given.
        const rawFrom = dateFromParam ? dateFromParam.substring(0, 10) : null;
        const rawTo = dateToParam ? dateToParam.substring(0, 10) : null;
        const dateParams = [];
        let dateWhere = "";
        if (rawFrom) { dateWhere += " AND dtl.date >= ?"; dateParams.push(`${rawFrom} 00:00:00`); }
        if (rawTo) { dateWhere += " AND dtl.date <= ?"; dateParams.push(`${rawTo} 23:59:59.999`); }

        // 1. Operator profile
        const [[operatorRow]] = await dbTenant(
            `
            SELECT o.id, o.operatorCode, o.name, o.status, o.baseRateType, o.hourlyRate,
                   n.name as nationality_name, lt.name as licenseType_name
            FROM \`operators\` o
            LEFT JOIN \`nationalities\` n ON n.id = o.nationalityId
            LEFT JOIN \`license_types\` lt ON lt.id = o.licenseTypeId
            WHERE o.id = ?
            LIMIT 1
        `,
            [opId]
        );

        if (!operatorRow) {
            return NextResponse.json({ message: "Operator not found" }, { status: 404 });
        }

        const hourlyRate = parseFloat(operatorRow.hourlyRate || 0);

        // Overtime/holiday hours are billed at a premium over the operator's flat rate
        // everywhere else in the app (see aggregateLogsIntoLines / invoices route) — the
        // report's estimated cost must use the same multipliers or it understates cost
        // for any operator with OT/holiday hours.
        const [[companySettingsRow]] = await dbTenant("SELECT overtimeMultiplier, holidayMultiplier FROM `company_settings` LIMIT 1");
        const overtimeMultiplier = Number(companySettingsRow?.overtimeMultiplier || 1.5);
        const holidayMultiplier = Number(companySettingsRow?.holidayMultiplier || 2.0);
        const estimateCost = (regularHours, overtimeHours, holidayHours) =>
            regularHours * hourlyRate + overtimeHours * hourlyRate * overtimeMultiplier + holidayHours * hourlyRate * holidayMultiplier;

        const operator = {
            id: operatorRow.id,
            operatorCode: operatorRow.operatorCode,
            name: operatorRow.name,
            status: operatorRow.status,
            baseRateType: operatorRow.baseRateType,
            hourlyRate,
            nationality: operatorRow.nationality_name || null,
            licenseType: operatorRow.licenseType_name || null,
        };

        // 2. Per-assignment breakdown for the period — which project/customer the operator
        //    worked on, whether it was internal work, and the hours logged against it.
        //    "period" mode aggregates each assignment across the whole date range (one row
        //    per assignment, with a First/Last date span); "daily" mode instead groups by
        //    assignment + date, giving one row per day actually worked on that assignment.
        const groupFields = isDaily
            ? "dtl.assignmentId, dtl.date, a.assignmentCode, a.isInternal, a.status, a.billingCycle, p.id, p.projectCode, p.name, c.id, c.companyName"
            : "dtl.assignmentId, a.assignmentCode, a.isInternal, a.status, a.billingCycle, p.id, p.projectCode, p.name, c.id, c.companyName";
        const dateSelect = isDaily
            ? "dtl.date as date,"
            : `COUNT(DISTINCT dtl.date) as daysWorked,
                   MIN(dtl.date) as firstDate,
                   MAX(dtl.date) as lastDate,`;
        const orderBy = isDaily ? "ORDER BY dtl.date ASC, dtl.assignmentId ASC" : "ORDER BY firstDate ASC";

        const [assignmentRows] = await dbTenant(
            `
            SELECT dtl.assignmentId,
                   a.assignmentCode, a.isInternal, a.status as assignmentStatus, a.billingCycle,
                   p.id as projectId, p.projectCode, p.name as projectName,
                   c.id as customerId, c.companyName,
                   GROUP_CONCAT(DISTINCT dtl.blockType) as blockTypes,
                   GROUP_CONCAT(DISTINCT v.vehicleCode ORDER BY v.vehicleCode) as vehicleCodes,
                   ${dateSelect}
                   SUM(dtl.regularHours) as regularHours,
                   SUM(dtl.overtimeHours) as overtimeHours,
                   SUM(dtl.holidayHours) as holidayHours,
                   SUM(dtl.workedHours) as workedHours
            FROM \`daily_time_logs\` dtl
            LEFT JOIN \`assignments\` a ON a.id = dtl.assignmentId
            LEFT JOIN \`projects\` p ON p.id = dtl.projectId
            LEFT JOIN \`customers\` c ON c.id = dtl.customerId
            LEFT JOIN \`vehicles\` v ON v.id = dtl.vehicleId
            WHERE dtl.operatorId = ? ${dateWhere}
            GROUP BY ${groupFields}
            ${orderBy}
        `,
            [opId, ...dateParams]
        );

        const assignments = (assignmentRows || []).map((r) => {
            const regularHours = parseFloat(r.regularHours || 0);
            const overtimeHours = parseFloat(r.overtimeHours || 0);
            const holidayHours = parseFloat(r.holidayHours || 0);
            const base = {
                assignmentId: r.assignmentId,
                assignmentCode: r.assignmentCode,
                isInternal: !!r.isInternal,
                status: r.assignmentStatus,
                billingCycle: r.billingCycle,
                project: r.projectId ? { id: r.projectId, projectCode: r.projectCode, name: r.projectName } : null,
                customer: r.customerId ? { id: r.customerId, companyName: r.companyName } : null,
                blockTypes: r.blockTypes ? r.blockTypes.split(",") : [],
                vehicleCodes: r.vehicleCodes ? r.vehicleCodes.split(",") : [],
                regularHours,
                overtimeHours,
                holidayHours,
                workedHours: parseFloat(r.workedHours || 0),
                estimatedCost: estimateCost(regularHours, overtimeHours, holidayHours),
            };
            return isDaily
                ? { ...base, date: r.date }
                : { ...base, firstDate: r.firstDate, lastDate: r.lastDate, daysWorked: r.daysWorked || 0 };
        });

        // 3. Period-level summary — queried separately (not summed from the grouped rows above)
        //    so overlapping dates across assignments aren't double-counted in daysWorked.
        const [[summaryRow]] = await dbTenant(
            `
            SELECT COUNT(DISTINCT dtl.date) as daysWorked,
                   COUNT(DISTINCT dtl.assignmentId) as totalAssignments,
                   COUNT(DISTINCT dtl.projectId) as totalProjects,
                   SUM(dtl.regularHours) as regularHours,
                   SUM(dtl.overtimeHours) as overtimeHours,
                   SUM(dtl.holidayHours) as holidayHours,
                   SUM(dtl.workedHours) as workedHours
            FROM \`daily_time_logs\` dtl
            WHERE dtl.operatorId = ? ${dateWhere}
        `,
            [opId, ...dateParams]
        );

        const summaryRegularHours = parseFloat(summaryRow?.regularHours || 0);
        const summaryOvertimeHours = parseFloat(summaryRow?.overtimeHours || 0);
        const summaryHolidayHours = parseFloat(summaryRow?.holidayHours || 0);
        const summary = {
            daysWorked: summaryRow?.daysWorked || 0,
            totalAssignments: summaryRow?.totalAssignments || 0,
            totalProjects: summaryRow?.totalProjects || 0,
            regularHours: summaryRegularHours,
            overtimeHours: summaryOvertimeHours,
            holidayHours: summaryHolidayHours,
            workedHours: parseFloat(summaryRow?.workedHours || 0),
            estimatedCost: estimateCost(summaryRegularHours, summaryOvertimeHours, summaryHolidayHours),
        };

        return NextResponse.json({
            operator,
            period: { startDate: rawFrom, endDate: rawTo },
            summary,
            assignments,
        });
    } catch (error) {
        console.error("Error fetching operator report:", error);
        return NextResponse.json({ message: "Error fetching operator report" }, { status: 500 });
    }
}
