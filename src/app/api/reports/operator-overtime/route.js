import { NextResponse } from "next/server";
import { format } from "date-fns";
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

        // Timed-shift columns (isTimedShift/shiftStartAt) are lazily migrated onto
        // daily_time_logs the first time a route that needs them runs (see
        // daily-time-log-columns.js) — this report is now one of them.
        await ensureDailyTimeLogColumns();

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

        // overtimeMultiplier/holidayMultiplier feed the cost formula (v2.8.1); overtimeStartsAfter/
        // weekendDays/weekendTreatedAs feed the regular/OT/holiday recompute below.
        const [[companySettingsRow]] = await dbTenant(
            "SELECT overtimeMultiplier, holidayMultiplier, overtimeStartsAfter, weekendTreatedAs, weekendDays FROM `company_settings` LIMIT 1"
        );
        const overtimeMultiplier = Number(companySettingsRow?.overtimeMultiplier || 1.5);
        const holidayMultiplier = Number(companySettingsRow?.holidayMultiplier || 2.0);
        const globalOvertimeStartsAfter = Number(companySettingsRow?.overtimeStartsAfter || 8);
        const weekendTreatedAs = companySettingsRow?.weekendTreatedAs || "OVERTIME";
        const weekendDays = Array.isArray(companySettingsRow?.weekendDays) ? companySettingsRow.weekendDays : [];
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

        // 2. Every raw daily_time_logs row this operator appears on, regardless of blockType —
        //    VEHICLE-with-operator, OPERATOR, or a detour service's VEHICLE/OPERATOR child block
        //    (a pure DETOUR parent block never writes its own log row: timeLogGenerator.js skips
        //    blockType === "DETOUR" and lets each child block log itself). Fetched ungrouped and
        //    recomputed in JS below instead of aggregated in SQL, because the STORED
        //    regularHours/overtimeHours/holidayHours/isWeekend/isHoliday columns are only
        //    trustworthy for OPERATOR-type rows — timeLogGenerator.js hardcodes every VEHICLE row
        //    to 100% regularHours no matter the actual hours, day of week, or weekend/holiday
        //    setting. That means an operator riding a VEHICLE block on a weekend, or working a
        //    long timed shift on a VEHICLE block, would otherwise show zero overtime here even
        //    though the same hours on an OPERATOR block would show real overtime. This query pulls
        //    what SQL can't safely pre-aggregate — raw workedHours plus enough context (date,
        //    per-project OT threshold override) — so every row gets the SAME split rule applied,
        //    regardless of which block type happened to carry it.
        const [rawRows] = await dbTenant(
            `
            SELECT dtl.assignmentId, dtl.date, dtl.blockType, dtl.workedHours, dtl.detourBlockId,
                   dtl.isTimedShift, dtl.shiftStartAt,
                   a.assignmentCode, a.isInternal, a.status as assignmentStatus, a.billingCycle,
                   p.id as projectId, p.projectCode, p.name as projectName,
                   p.fullDayHours as projFullDayHours, p.overtimeStartsAfter as projOvertimeStartsAfter,
                   c.id as customerId, c.companyName,
                   v.vehicleCode
            FROM \`daily_time_logs\` dtl
            LEFT JOIN \`assignments\` a ON a.id = dtl.assignmentId
            LEFT JOIN \`projects\` p ON p.id = dtl.projectId
            LEFT JOIN \`customers\` c ON c.id = dtl.customerId
            LEFT JOIN \`vehicles\` v ON v.id = dtl.vehicleId
            WHERE dtl.operatorId = ? ${dateWhere}
            ORDER BY dtl.date ASC, dtl.assignmentId ASC
        `,
            [opId, ...dateParams]
        );

        // Regular/OT/holiday split for one worked-hours row, using the exact rule
        // timeLogGenerator.js applies to OPERATOR blocks (project OT-threshold override, else the
        // global setting; a weekend day routes its hours to holiday or overtime per the CURRENT
        // company weekendTreatedAs setting) — just applied uniformly to every row here instead of
        // only to that one blockType. Re-derived live rather than trusting the stored
        // isWeekend/isHoliday flags, per the ask to check current project/global settings; this
        // does mean a row can read differently today than the day it was generated if someone has
        // since changed the weekend/OT settings — day-of-week itself never changes, only which
        // bucket (regular/OT/holiday) a weekend day's hours land in.
        const toDateKey = (d) => format(new Date(d), "yyyy-MM-dd");
        const computeHourSplit = (workedHours, dateValue, projFullDayHours, projOvertimeStartsAfter) => {
            let otLimit = globalOvertimeStartsAfter;
            if (projOvertimeStartsAfter !== null && projOvertimeStartsAfter !== undefined) otLimit = Number(projOvertimeStartsAfter);
            else if (projFullDayHours !== null && projFullDayHours !== undefined) otLimit = Number(projFullDayHours);

            const dayName = format(new Date(dateValue), "EEEE");
            const isWeekend = weekendDays.includes(dayName);
            const isHoliday = isWeekend && weekendTreatedAs === "HOLIDAY";

            if (isHoliday) return { regularHours: 0, overtimeHours: 0, holidayHours: workedHours, isWeekend };
            if (isWeekend && weekendTreatedAs === "OVERTIME") return { regularHours: 0, overtimeHours: workedHours, holidayHours: 0, isWeekend };
            return { regularHours: Math.min(workedHours, otLimit), overtimeHours: Math.max(0, workedHours - otLimit), holidayHours: 0, isWeekend };
        };

        const shiftLabel = (row) =>
            row.isTimedShift
                ? `${format(new Date(row.shiftStartAt), "HH:mm")} (${row.workedHours.toFixed(1)}h)`
                : `Full Day (${row.workedHours.toFixed(1)}h)`;

        const computedRows = (rawRows || []).map((r) => {
            const workedHours = parseFloat(r.workedHours || 0);
            const split = computeHourSplit(workedHours, r.date, r.projFullDayHours, r.projOvertimeStartsAfter);
            return { ...r, workedHours, ...split };
        });

        // 3. Group into one row per assignment ("period" mode) or per assignment+date ("daily"
        //    mode). Map insertion order follows the query's date-ASC order, so each key's first
        //    insertion happens at its earliest date — assignments come out ordered by firstDate,
        //    and daily rows by date, without a separate sort.
        const groups = new Map();
        for (const r of computedRows) {
            const dateKey = toDateKey(r.date);
            const key = isDaily ? `${r.assignmentId}::${dateKey}` : String(r.assignmentId);
            let g = groups.get(key);
            if (!g) {
                g = {
                    assignmentId: r.assignmentId,
                    assignmentCode: r.assignmentCode,
                    isInternal: !!r.isInternal,
                    status: r.assignmentStatus,
                    billingCycle: r.billingCycle,
                    project: r.projectId ? { id: r.projectId, projectCode: r.projectCode, name: r.projectName } : null,
                    customer: r.customerId ? { id: r.customerId, companyName: r.companyName } : null,
                    blockTypes: new Set(),
                    vehicleCodes: new Set(),
                    dates: new Set(),
                    hasDetour: false,
                    isWeekend: false,
                    timedDates: new Set(),
                    shifts: [],
                    regularHours: 0,
                    overtimeHours: 0,
                    holidayHours: 0,
                    workedHours: 0,
                    date: isDaily ? dateKey : undefined,
                };
                groups.set(key, g);
            }
            g.blockTypes.add(r.blockType);
            if (r.vehicleCode) g.vehicleCodes.add(r.vehicleCode);
            g.dates.add(dateKey);
            g.regularHours += r.regularHours;
            g.overtimeHours += r.overtimeHours;
            g.holidayHours += r.holidayHours;
            g.workedHours += r.workedHours;
            g.isWeekend = g.isWeekend || r.isWeekend;
            g.hasDetour = g.hasDetour || !!r.detourBlockId;
            if (r.isTimedShift) g.timedDates.add(dateKey);
            g.shifts.push(shiftLabel(r));
        }

        const assignments = Array.from(groups.values()).map((g) => {
            const dates = Array.from(g.dates).sort();
            const timedCount = g.timedDates.size;
            const base = {
                assignmentId: g.assignmentId,
                assignmentCode: g.assignmentCode,
                isInternal: g.isInternal,
                status: g.status,
                billingCycle: g.billingCycle,
                project: g.project,
                customer: g.customer,
                blockTypes: Array.from(g.blockTypes),
                vehicleCodes: Array.from(g.vehicleCodes),
                isDetour: g.hasDetour,
                hasTimedShift: timedCount > 0,
                regularHours: g.regularHours,
                overtimeHours: g.overtimeHours,
                holidayHours: g.holidayHours,
                workedHours: g.workedHours,
                estimatedCost: estimateCost(g.regularHours, g.overtimeHours, g.holidayHours),
            };
            if (isDaily) {
                return { ...base, date: `${g.date} 00:00:00`, isWeekend: g.isWeekend, shiftLabel: g.shifts.join(" + ") };
            }
            // A Period-mode row can span days that were timed shifts and days that were full-day
            // bookings (e.g. an operator switched from a full-day pattern to a night shift partway
            // through the assignment) — "Mixed" alone would hide that split, so spell out the count
            // on each side rather than leave the reader to guess from the aggregated hour totals.
            const fullDayCount = dates.length - timedCount;
            const shiftLabel = timedCount === 0 ? "Full Day" : fullDayCount === 0 ? "Timed Shift" : `Mixed (${timedCount} Timed / ${fullDayCount} Full Day)`;
            return {
                ...base,
                firstDate: `${dates[0]} 00:00:00`,
                lastDate: `${dates[dates.length - 1]} 00:00:00`,
                daysWorked: dates.length,
                shiftLabel,
            };
        });

        // 4. Operator-wide summary — a distinct-date Set over every raw row (not a sum of the
        //    per-assignment groups above), so overlapping dates across assignments aren't
        //    double-counted in daysWorked. This replaces what used to be a separate SQL query;
        //    that query's SUM(regularHours)/SUM(overtimeHours) would have re-introduced the exact
        //    VEHICLE-block bug this recompute fixes, so it's built from computedRows instead.
        const summaryDates = new Set();
        const summaryAssignmentIds = new Set();
        const summaryProjectIds = new Set();
        let summaryRegular = 0, summaryOvertime = 0, summaryHoliday = 0, summaryWorked = 0;
        for (const r of computedRows) {
            summaryDates.add(toDateKey(r.date));
            summaryAssignmentIds.add(r.assignmentId);
            if (r.projectId) summaryProjectIds.add(r.projectId);
            summaryRegular += r.regularHours;
            summaryOvertime += r.overtimeHours;
            summaryHoliday += r.holidayHours;
            summaryWorked += r.workedHours;
        }
        const summary = {
            daysWorked: summaryDates.size,
            totalAssignments: summaryAssignmentIds.size,
            totalProjects: summaryProjectIds.size,
            regularHours: summaryRegular,
            overtimeHours: summaryOvertime,
            holidayHours: summaryHoliday,
            workedHours: summaryWorked,
            estimatedCost: estimateCost(summaryRegular, summaryOvertime, summaryHoliday),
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
