import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { ensureDailyTimeLogColumns } from "@/app/lib/daily-time-log-columns";
import { hourBucketsSql } from "@/app/lib/report-snapshots";
import { ensureTimesheetLineColumns } from "@/app/lib/timesheet-line-columns";

export async function GET(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const hasPermission = await verifySessionPermission(session, "Reports", "View");
        if (!hasPermission) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        await ensureDailyTimeLogColumns();

        const { searchParams } = new URL(request.url);
        const projectIdParam = searchParams.get("projectId");
        const customerIdParam = searchParams.get("customerId");
        const startDate = searchParams.get("startDate");
        const endDate = searchParams.get("endDate");

        if (!projectIdParam) {
            return NextResponse.json({ message: "projectId is required" }, { status: 400 });
        }

        const isAll = projectIdParam === "all";

        let projectIds;
        if (isAll) {
            const params = [];
            let where = "1=1";
            if (customerIdParam && customerIdParam !== "all") {
                where += " AND p.customerId = ?";
                params.push(parseInt(customerIdParam));
            }
            const [rows] = await dbTenant(`SELECT p.id FROM \`projects\` p WHERE ${where} ORDER BY p.name ASC`, params);
            projectIds = (rows || []).map((r) => r.id);
        } else {
            projectIds = [parseInt(projectIdParam)];
        }

        const projects = [];
        for (const pid of projectIds) {
            const report = await buildProjectReport(pid, startDate, endDate);
            if (report) projects.push(report);
        }

        if (!isAll && projects.length === 0) {
            return NextResponse.json({ message: "Project not found" }, { status: 404 });
        }

        const grandSummary = projects.reduce(
            (acc, p) => {
                acc.totalProjects += 1;
                acc.totalAssignments += p.summary.totalAssignments;
                acc.totalTimesheets += p.summary.totalTimesheets;
                acc.totalInvoiced += p.summary.totalInvoiced;
                acc.totalExpenses += p.summary.totalExpenses;
                acc.totalActualHours += p.summary.totalActualHours;
                acc.totalEstimatedCost += p.summary.totalEstimatedCost;
                return acc;
            },
            { totalProjects: 0, totalAssignments: 0, totalTimesheets: 0, totalInvoiced: 0, totalExpenses: 0, totalActualHours: 0, totalEstimatedCost: 0 }
        );

        return NextResponse.json({
            mode: isAll ? "all" : "single",
            projects,
            grandSummary,
        });
    } catch (error) {
        console.error("Error fetching project report:", error);
        return NextResponse.json({ message: "Error fetching project report" }, { status: 500 });
    }
}

async function buildProjectReport(pid, startDate, endDate) {
    // 1. Project Overview
    const [[projectRow]] = await dbTenant(
        `
        SELECT p.id, p.projectCode, p.name, p.location, p.lpoNumber, p.status, p.billingCycle, p.fullDayHours,
               c.id as customer_id, c.companyName as customer_companyName
        FROM \`projects\` p
        LEFT JOIN \`customers\` c ON c.id = p.customerId
        WHERE p.id = ?
        LIMIT 1
    `,
        [pid]
    );

    if (!projectRow) return null;

    // Same fullDayHours/multiplier resolution as invoices/route.js — needed below to convert a
    // VEHICLE row's day/month-rate `rateSnapshot` into an hourly-equivalent before multiplying
    // by workedHours, and to apply the OT/holiday premium to a riding operator's cost.
    const [[companySettingsRow]] = await dbTenant(
        "SELECT * FROM `company_settings` LIMIT 1"
    );
    const fullDayHours = Number(projectRow.fullDayHours) > 0
        ? Number(projectRow.fullDayHours)
        : Number(companySettingsRow?.fullDayHours || 8);
    // MONTHLY divisor for the log-based cost estimate (live company basis; no timesheet to read a frozen one from).
    const monthlyDivisorSql = companySettingsRow?.monthlyRateBasis === "CALENDAR_MONTH" ? "DAY(LAST_DAY(dtl.date))" : "30";
    const overtimeMultiplier = Number(companySettingsRow?.overtimeMultiplier || 1.5);
    const holidayMultiplier = Number(companySettingsRow?.holidayMultiplier || 2.0);

    const project = {
        id: projectRow.id,
        projectCode: projectRow.projectCode,
        name: projectRow.name,
        location: projectRow.location,
        lpoNumber: projectRow.lpoNumber,
        status: projectRow.status,
        billingCycle: projectRow.billingCycle,
        customer: { id: projectRow.customer_id, companyName: projectRow.customer_companyName },
    };

    // Date filters (reused across timesheets, invoices, expenses, daily time logs)
    const dateParams = [];
    let dateWhere = "";
    if (startDate) {
        dateWhere += " AND date_col >= ?";
        dateParams.push(`${startDate.substring(0, 10)} 00:00:00`);
    }
    if (endDate) {
        dateWhere += " AND date_col <= ?";
        dateParams.push(`${endDate.substring(0, 10)} 23:59:59`);
    }

    // 2. Assignments
    const [assignmentRows] = await dbTenant(
        `
        SELECT id, assignmentCode, startDate, endDate, status, billingCycle, isInternal, enableAutoTimeLogs
        FROM \`assignments\`
        WHERE projectId = ?
        ORDER BY startDate ASC
    `,
        [pid]
    );

    const assignmentIds = (assignmentRows || []).map((a) => a.id);

    // 2a. Resource blocks for all assignments (batched in one query)
    const blocksByAssignment = {};
    if (assignmentIds.length > 0) {
        const placeholders = assignmentIds.map(() => "?").join(",");
        const [blockRows] = await dbTenant(
            `
            SELECT b.id, b.assignmentId, b.blockType, b.startDate, b.endDate,
                   b.quantity, b.billingCycle, b.status, b.plannedOvertimeHours,
                   b.detourBlockId, b.operatorId,
                   v.vehicleCode, v.baseRentAmount AS vehicle_hourlyRate,
                   o.name AS operator_name, o.hourlyRate AS operator_hourlyRate,
                   m.name AS material_name, m.costPerDay AS material_dailyRate,
                   l.labourType, l.costPerDay AS labour_dailyRate, l.labourMode AS labour_mode, l.hourlyRate AS labour_hourlyRate,
                   dt.name AS detour_name, dt.templateCode AS detour_code
            FROM \`assignment_blocks\` b
            LEFT JOIN \`vehicles\` v ON v.id = b.vehicleId
            LEFT JOIN \`operators\` o ON o.id = b.operatorId
            LEFT JOIN \`materials\` m ON m.id = b.materialId
            LEFT JOIN \`labours\` l ON l.id = b.labourTypeId
            LEFT JOIN \`detour_service_templates\` dt ON dt.id = b.detourTemplateId
            WHERE b.assignmentId IN (${placeholders})
            ORDER BY b.blockType, b.startDate ASC
        `,
            assignmentIds
        );

        for (const b of blockRows || []) {
            if (!blocksByAssignment[b.assignmentId]) blocksByAssignment[b.assignmentId] = [];
            blocksByAssignment[b.assignmentId].push(b);
        }
    }

    // 2b. Actual worked hours/quantity from daily_time_logs, aggregated per resource block and per assignment
    const dtlByBlock = {};
    const dtlByAssignment = {};
    if (assignmentIds.length > 0) {
        const dtlDateWhere = dateWhere.replace(/date_col/g, "dtl.date");
        const placeholders = assignmentIds.map(() => "?").join(",");

        const [dtlBlockRows] = await dbTenant(
            `
            SELECT dtl.assignmentBlockId,
                   COUNT(*) as dtlCount,
                   SUM(dtl.regularHours) as regularHours,
                   SUM(dtl.overtimeHours) as overtimeHours,
                   SUM(dtl.holidayHours) as holidayHours,
                   SUM(dtl.workedHours) as workedHours,
                   SUM(dtl.quantity) as totalQuantity,
                   -- A VEHICLE row's rateSnapshot is stored in whatever unit the vehicle's own
                   -- baseRentAmount uses (per-day or per-month for a DAILY/MONTHLY vehicle) —
                   -- workedHours can't be multiplied against it directly without converting to
                   -- an hourly-equivalent first, or the cost comes out 8x-240x too high. Every
                   -- other blockType's rateSnapshot is already an hourly rate. The unit is the log's
                   -- own rentTypeSnapshot; the vehicle's CURRENT type is only the fallback for old rows.
                   SUM(COALESCE(dtl.workedHours,0) * (CASE
                       WHEN dtl.blockType = 'VEHICLE' OR dtl.blockType IS NULL THEN (CASE (CASE WHEN dtl.rateSnapshot IS NOT NULL AND dtl.rentTypeSnapshot IS NOT NULL THEN dtl.rentTypeSnapshot ELSE v.baseRentType END)
                           WHEN 'DAILY' THEN COALESCE(dtl.rateSnapshot, v.baseRentAmount, 0) / ?
                           WHEN 'MONTHLY' THEN COALESCE(dtl.rateSnapshot, v.baseRentAmount, 0) / ${monthlyDivisorSql} / ?
                           ELSE COALESCE(dtl.rateSnapshot, v.baseRentAmount, 0)
                       END)
                       ELSE COALESCE(dtl.rateSnapshot,0)
                   END)) as hoursCost,
                   -- A standalone OPERATOR block (and an operator on a detour) bills OT/holiday
                   -- hours at a premium from the buckets stamped on the log, like the timesheet
                   -- does; the flat workedHours*rate above understated it. Only used for
                   -- blockType OPERATOR (see operatorBlockCost below).
                   SUM(CASE WHEN dtl.blockType = 'OPERATOR' THEN
                           COALESCE(dtl.regularHours,0) * COALESCE(dtl.rateSnapshot, opl.hourlyRate, 0)
                         + COALESCE(dtl.overtimeHours,0) * COALESCE(dtl.rateSnapshot, opl.hourlyRate, 0) * ?
                         + COALESCE(dtl.holidayHours,0) * COALESCE(dtl.rateSnapshot, opl.hourlyRate, 0) * ?
                       ELSE 0 END) as operatorBlockCost,
                   SUM(COALESCE(dtl.quantity,0) * COALESCE(dtl.rateSnapshot,0)) as qtyCost,
                   -- Person-mode labour logs carry hours (like an operator) instead of a quantity:
                   -- cost them with the same OT/holiday premium. Decided per log from its own
                   -- labourMode snapshot, never the live labour setting.
                   SUM(CASE WHEN dtl.labourMode = 'PERSON' THEN 1 ELSE 0 END) as personLogCount,
                   SUM(CASE WHEN dtl.labourMode = 'PERSON' THEN
                           COALESCE(dtl.regularHours,0) * COALESCE(dtl.rateSnapshot,0)
                         + COALESCE(dtl.overtimeHours,0) * COALESCE(dtl.rateSnapshot,0) * ?
                         + COALESCE(dtl.holidayHours,0) * COALESCE(dtl.rateSnapshot,0) * ?
                       ELSE 0 END) as personHoursCost,
                   SUM(dtl.operatorRegularHours) as operatorRegularHours,
                   SUM(dtl.operatorOvertimeHours) as operatorOvertimeHours,
                   SUM(dtl.operatorHolidayHours) as operatorHolidayHours,
                   -- Riding operator's cost, with the same OT/holiday premium every other cost
                   -- site in the app applies — a flat workedHours*rate here understated it.
                   SUM(COALESCE(dtl.operatorRegularHours,0) * COALESCE(dtl.operatorRateSnapshot, opl.hourlyRate, 0)
                       + COALESCE(dtl.operatorOvertimeHours,0) * COALESCE(dtl.operatorRateSnapshot, opl.hourlyRate, 0) * ?
                       + COALESCE(dtl.operatorHolidayHours,0) * COALESCE(dtl.operatorRateSnapshot, opl.hourlyRate, 0) * ?) as operatorHoursCost
            FROM \`daily_time_logs\` dtl
            LEFT JOIN \`vehicles\` v ON v.id = dtl.vehicleId
            LEFT JOIN \`operators\` opl ON opl.id = dtl.operatorId
            WHERE dtl.assignmentId IN (${placeholders}) AND dtl.assignmentBlockId IS NOT NULL ${dtlDateWhere}
            GROUP BY dtl.assignmentBlockId
        `,
            [fullDayHours, fullDayHours, overtimeMultiplier, holidayMultiplier, overtimeMultiplier, holidayMultiplier, overtimeMultiplier, holidayMultiplier, ...assignmentIds, ...dateParams]
        );
        for (const row of dtlBlockRows || []) {
            dtlByBlock[row.assignmentBlockId] = row;
        }

        const assignmentHours = hourBucketsSql("dtl");
        const [dtlAssignmentRows] = await dbTenant(
            `
            SELECT dtl.assignmentId,
                   COUNT(DISTINCT dtl.date) as workedDays,
                   -- A riding operator's real split lives in operator*Hours (the vehicle's own
                   -- columns stay flat), so those rows contribute the operator's split and
                   -- regular + OT + holiday adds up to workedHours (see hourBucketsSql).
                   SUM(${assignmentHours.regular}) as regularHours,
                   SUM(${assignmentHours.overtime}) as overtimeHours,
                   SUM(${assignmentHours.holiday}) as holidayHours,
                   SUM(dtl.workedHours) as workedHours
            FROM \`daily_time_logs\` dtl
            WHERE dtl.assignmentId IN (${placeholders}) ${dtlDateWhere}
            GROUP BY dtl.assignmentId
        `,
            [...assignmentIds, ...dateParams]
        );
        for (const row of dtlAssignmentRows || []) {
            dtlByAssignment[row.assignmentId] = row;
        }
    }

    const assignments = [];
    let totalActualHours = 0;
    let totalEstimatedCost = 0;

    for (const a of assignmentRows || []) {
        const blocks = blocksByAssignment[a.id] || [];
        const vehicles = [];
        const operators = [];
        const materials = [];
        const labours = [];
        const detours = [];

        for (const b of blocks) {
            const dtl = dtlByBlock[b.id];
            let actual = null;
            if (dtl) {
                const isPersonLabour = b.blockType === "LABOUR" && Number(dtl.personLogCount || 0) > 0;
                const isQuantityBased = b.blockType === "MATERIAL" || (b.blockType === "LABOUR" && !isPersonLabour);
                const estimatedCost = parseFloat((isPersonLabour ? dtl.personHoursCost : isQuantityBased ? dtl.qtyCost : b.blockType === "OPERATOR" ? dtl.operatorBlockCost : dtl.hoursCost) || 0);
                actual = {
                    days: dtl.dtlCount || 0,
                    regularHours: parseFloat(dtl.regularHours || 0),
                    overtimeHours: parseFloat(dtl.overtimeHours || 0),
                    holidayHours: parseFloat(dtl.holidayHours || 0),
                    workedHours: parseFloat(dtl.workedHours || 0),
                    quantity: parseFloat(dtl.totalQuantity || 0),
                    estimatedCost,
                };
                totalEstimatedCost += estimatedCost;
            }

            const base = {
                billingCycle: b.billingCycle,
                status: b.status,
                plannedOvertimeHours: b.plannedOvertimeHours != null ? parseFloat(b.plannedOvertimeHours) : null,
                startDate: b.startDate,
                endDate: b.endDate,
                actual,
            };

            if (b.blockType === "VEHICLE" && !b.detourBlockId) {
                vehicles.push({ ...base, vehicleCode: b.vehicleCode, hourlyRate: b.vehicle_hourlyRate });
                // A riding operator's real OT/holiday lives in the block's operator*Hours
                // columns (the vehicle's own regularHours/overtimeHours above stay flat) —
                // surface them as a proper operators[] entry so this operator's hours aren't
                // only reachable by digging into the vehicle block they happened to ride.
                if (b.operatorId) {
                    const operatorActual = dtl
                        ? {
                              days: dtl.dtlCount || 0,
                              regularHours: parseFloat(dtl.operatorRegularHours || 0),
                              overtimeHours: parseFloat(dtl.operatorOvertimeHours || 0),
                              holidayHours: parseFloat(dtl.operatorHolidayHours || 0),
                              workedHours: parseFloat(dtl.workedHours || 0),
                              estimatedCost: parseFloat(dtl.operatorHoursCost || 0),
                          }
                        : null;
                    if (operatorActual) totalEstimatedCost += operatorActual.estimatedCost;
                    operators.push({
                        billingCycle: b.billingCycle,
                        status: b.status,
                        plannedOvertimeHours: base.plannedOvertimeHours,
                        startDate: b.startDate,
                        endDate: b.endDate,
                        name: b.operator_name,
                        hourlyRate: b.operator_hourlyRate,
                        viaVehicle: b.vehicleCode || true,
                        actual: operatorActual,
                    });
                }
            } else if (b.blockType === "OPERATOR" && !b.detourBlockId) {
                operators.push({ ...base, name: b.operator_name, hourlyRate: b.operator_hourlyRate });
            } else if (b.blockType === "MATERIAL" && !b.detourBlockId) {
                materials.push({ ...base, name: b.material_name, quantity: b.quantity, dailyRate: b.material_dailyRate });
            } else if (b.blockType === "LABOUR" && !b.detourBlockId) {
                labours.push({ ...base, labourType: b.labourType, labourMode: b.labour_mode || "QUANTITY", quantity: b.quantity, dailyRate: b.labour_dailyRate, hourlyRate: b.labour_hourlyRate });
            } else if (b.blockType === "DETOUR" && !b.detourBlockId) {
                detours.push({ ...base, name: b.detour_name, templateCode: b.detour_code });
            }
        }

        const dtlAgg = dtlByAssignment[a.id];
        const actuals = dtlAgg
            ? {
                  workedDays: dtlAgg.workedDays || 0,
                  regularHours: parseFloat(dtlAgg.regularHours || 0),
                  overtimeHours: parseFloat(dtlAgg.overtimeHours || 0),
                  holidayHours: parseFloat(dtlAgg.holidayHours || 0),
                  workedHours: parseFloat(dtlAgg.workedHours || 0),
              }
            : { workedDays: 0, regularHours: 0, overtimeHours: 0, holidayHours: 0, workedHours: 0 };
        totalActualHours += actuals.workedHours;

        assignments.push({
            id: a.id,
            assignmentCode: a.assignmentCode,
            startDate: a.startDate,
            endDate: a.endDate,
            status: a.status,
            billingCycle: a.billingCycle,
            isInternal: !!a.isInternal,
            enableAutoTimeLogs: !!a.enableAutoTimeLogs,
            resources: { vehicles, operators, materials, labours, detours },
            actuals,
        });
    }

    // 3. Timesheets, enriched with line-level hours/amount and linked assignments
    const tsDateWhere = dateWhere.replace(/date_col/g, "t.periodStart");
    const [timesheetRows] = await dbTenant(
        `
        SELECT id, timesheetCode, periodStart, periodEnd, status, generatedAt, isInternal
        FROM \`timesheets\` t
        WHERE projectId = ? ${tsDateWhere}
        ORDER BY periodStart DESC
    `,
        [pid, ...dateParams]
    );

    const timesheetIds = (timesheetRows || []).map((t) => t.id);
    const lineAggByTimesheet = {};
    const assignmentCodesByTimesheet = {};
    if (timesheetIds.length > 0) {
        const placeholders = timesheetIds.map(() => "?").join(",");
        await ensureTimesheetLineColumns(); // assignmentBlockId is a lazily-added column
        const pairedVehicleLine = `(tl.blockType = 'VEHICLE' AND EXISTS (
            SELECT 1 FROM \`timesheet_lines\` po
            WHERE po.timesheetId = tl.timesheetId AND po.blockType = 'OPERATOR'
              AND po.vehicleId = tl.vehicleId AND po.date = tl.date AND po.assignmentBlockId <=> tl.assignmentBlockId))`;
        const [lineRows] = await dbTenant(
            `
            SELECT tl.timesheetId,
                   COUNT(*) as lineCount,
                   -- Hours skip a VEHICLE line that is paired with its riding operator's OPERATOR line
                   -- (same timesheet/date/vehicle/block): same physical hours, counted once - the rule
                   -- the timesheet PDF and e-mail use. Amounts still sum every line.
                   SUM(CASE WHEN ${pairedVehicleLine} THEN 0 ELSE tl.regularHours END) as regularHours,
                   SUM(CASE WHEN ${pairedVehicleLine} THEN 0 ELSE tl.overtimeHours END) as overtimeHours,
                   SUM(CASE WHEN ${pairedVehicleLine} THEN 0 ELSE tl.holidayHours END) as holidayHours,
                   SUM(CASE WHEN ${pairedVehicleLine} THEN 0 ELSE tl.totalHours END) as totalHours,
                   SUM(tl.calculatedAmount) as totalAmount
            FROM \`timesheet_lines\` tl
            WHERE tl.timesheetId IN (${placeholders})
            GROUP BY tl.timesheetId
        `,
            timesheetIds
        );
        for (const row of lineRows || []) lineAggByTimesheet[row.timesheetId] = row;

        const [linkRows] = await dbTenant(
            `
            SELECT ta.timesheetId, a.assignmentCode
            FROM \`timesheet_assignments\` ta
            JOIN \`assignments\` a ON a.id = ta.assignmentId
            WHERE ta.timesheetId IN (${placeholders})
        `,
            timesheetIds
        );
        for (const row of linkRows || []) {
            if (!assignmentCodesByTimesheet[row.timesheetId]) assignmentCodesByTimesheet[row.timesheetId] = [];
            assignmentCodesByTimesheet[row.timesheetId].push(row.assignmentCode);
        }
    }

    const timesheets = (timesheetRows || []).map((t) => {
        const agg = lineAggByTimesheet[t.id];
        return {
            id: t.id,
            timesheetCode: t.timesheetCode,
            periodStart: t.periodStart,
            periodEnd: t.periodEnd,
            status: t.status,
            generatedAt: t.generatedAt,
            isInternal: !!t.isInternal,
            lineCount: agg ? agg.lineCount : 0,
            regularHours: agg ? parseFloat(agg.regularHours || 0) : 0,
            overtimeHours: agg ? parseFloat(agg.overtimeHours || 0) : 0,
            holidayHours: agg ? parseFloat(agg.holidayHours || 0) : 0,
            totalHours: agg ? parseFloat(agg.totalHours || 0) : 0,
            totalAmount: agg ? parseFloat(agg.totalAmount || 0) : 0,
            assignmentCodes: assignmentCodesByTimesheet[t.id] || [],
        };
    });

    // 4. Invoices
    const invDateWhere = dateWhere.replace(/date_col/g, "i.date");
    const [invoiceRows] = await dbTenant(
        `
        SELECT i.id, i.invoiceNumber, i.date, i.dueDate, i.status, i.grandTotal as totalAmount, i.subtotal
        FROM \`invoices\` i
        WHERE i.projectId = ? ${invDateWhere}
        ORDER BY i.date DESC
    `,
        [pid, ...dateParams]
    );

    // 5. Expenses — direct (projectId) + assignment-linked
    const expDateWhere = dateWhere.replace(/date_col/g, "e.date");
    let expensesQuery;
    let expensesParams;

    if (assignmentIds.length > 0) {
        const placeholders = assignmentIds.map(() => "?").join(",");
        expensesQuery = `
            SELECT DISTINCT e.id, e.expenseCode, e.date, e.amount, e.status, e.description,
                   et.name AS expenseType_name,
                   v.vehicleCode,
                   o.name AS operator_name,
                   lb.labourType AS labour_name,
                   a.assignmentCode
            FROM \`expenses\` e
            LEFT JOIN \`expense_types\` et ON et.id = e.expenseTypeId
            LEFT JOIN \`vehicles\` v ON v.id = e.vehicleId
            LEFT JOIN \`operators\` o ON o.id = e.operatorId
            LEFT JOIN \`labours\` lb ON lb.id = e.labourId
            LEFT JOIN \`assignments\` a ON a.id = e.assignmentId
            WHERE (e.projectId = ? OR e.assignmentId IN (${placeholders})) ${expDateWhere}
            ORDER BY e.date DESC
        `;
        expensesParams = [pid, ...assignmentIds, ...dateParams];
    } else {
        expensesQuery = `
            SELECT e.id, e.expenseCode, e.date, e.amount, e.status, e.description,
                   et.name AS expenseType_name,
                   v.vehicleCode,
                   o.name AS operator_name,
                   lb.labourType AS labour_name,
                   a.assignmentCode
            FROM \`expenses\` e
            LEFT JOIN \`expense_types\` et ON et.id = e.expenseTypeId
            LEFT JOIN \`vehicles\` v ON v.id = e.vehicleId
            LEFT JOIN \`operators\` o ON o.id = e.operatorId
            LEFT JOIN \`labours\` lb ON lb.id = e.labourId
            LEFT JOIN \`assignments\` a ON a.id = e.assignmentId
            WHERE e.projectId = ? ${expDateWhere}
            ORDER BY e.date DESC
        `;
        expensesParams = [pid, ...dateParams];
    }

    const [expenseRows] = await dbTenant(expensesQuery, expensesParams);

    const expenses = (expenseRows || []).map((e) => ({
        id: e.id,
        expenseCode: e.expenseCode,
        date: e.date,
        amount: parseFloat(e.amount || 0),
        status: e.status,
        description: e.description,
        expenseType: { name: e.expenseType_name },
        vehicle: e.vehicleCode ? { vehicleCode: e.vehicleCode } : null,
        operator: e.operator_name ? { name: e.operator_name } : null,
        labour: e.labour_name ? { name: e.labour_name } : null,
        assignment: e.assignmentCode ? { assignmentCode: e.assignmentCode } : null,
    }));

    // 6. Summary
    // Revenue is compared with cost, so it is the ex-VAT subtotal (VAT is the government's, not income).
    const totalInvoiced = (invoiceRows || []).reduce((sum, i) => sum + parseFloat(i.subtotal ?? i.totalAmount ?? 0), 0);
    const totalExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);

    return {
        project,
        assignments,
        timesheets,
        invoices: (invoiceRows || []).map((i) => ({ ...i, totalAmount: parseFloat(i.totalAmount || 0) })),
        expenses,
        summary: {
            totalAssignments: (assignmentRows || []).length,
            totalTimesheets: timesheets.length,
            totalInvoiced,
            totalExpenses,
            totalActualHours,
            totalEstimatedCost,
        },
    };
}
