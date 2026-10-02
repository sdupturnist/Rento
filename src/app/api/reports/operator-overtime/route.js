import { NextResponse } from "next/server";
import { format } from "date-fns";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { ensureDailyTimeLogColumns } from "@/app/lib/daily-time-log-columns";
import { splitOperatorHours } from "@/app/lib/hour-split";
import { getStoredHourBuckets, getRowHourlyRate, priceHours } from "@/app/lib/report-snapshots";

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
        // Cost is priced per log row from the rate stamped on that log (see computedRows below);
        // `hourlyRate` (today's rate) is only the fallback for legacy rows with no snapshot.
        const estimateCost = (regularHours, overtimeHours, holidayHours, rate = hourlyRate) =>
            priceHours({ regularHours, overtimeHours, holidayHours }, rate, overtimeMultiplier, holidayMultiplier);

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

        // NOTE (v-current): the stored buckets/rate snapshots are now PREFERRED (see computedRows);
        // the live recompute described below only applies to legacy rows with NULL snapshot columns.
        // 2. Every raw daily_time_logs row this operator appears on, regardless of blockType —
        //    VEHICLE-with-operator, OPERATOR, or a detour service's VEHICLE/OPERATOR child block
        //    (a pure DETOUR parent block never writes its own log row: timeLogGenerator.js skips
        //    blockType === "DETOUR" and lets each child block log itself). Fetched ungrouped and
        //    recomputed live in JS below (via the same splitOperatorHours() every write path
        //    uses) instead of trusting the stored regularHours/overtimeHours/holidayHours /
        //    operatorRegularHours/operatorOvertimeHours/operatorHolidayHours columns — those are
        //    snapshotted against whatever the OT/weekend settings were AT LOG-GENERATION TIME,
        //    while this report intentionally reflects the CURRENT project/global settings, per
        //    the original ask. A row can therefore read differently today than it did the day it
        //    was generated if someone has since changed the weekend/OT settings — day-of-week
        //    itself never changes, only which bucket (regular/OT/holiday) it lands in. This query
        //    pulls what SQL can't safely pre-aggregate — raw workedHours plus enough context (date,
        //    per-project OT threshold override) — so every row gets the SAME split rule applied,
        //    regardless of which block type happened to carry it.
        const [rawRows] = await dbTenant(
            `
            SELECT dtl.assignmentId, dtl.date, dtl.blockType, dtl.workedHours, dtl.detourBlockId,
                   dtl.isTimedShift, dtl.shiftStartAt, dtl.isHoliday, dtl.operatorIsHoliday, dtl.isWeekend,
                   dtl.regularHours, dtl.overtimeHours, dtl.holidayHours,
                   dtl.operatorRegularHours, dtl.operatorOvertimeHours, dtl.operatorHolidayHours,
                   dtl.rateSnapshot, dtl.operatorRateSnapshot,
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
        const computeHourSplit = (workedHours, dateValue, projFullDayHours, projOvertimeStartsAfter, isHolidayFlag) => {
            // Same resolveDayHourLimits() order every write path uses: a project's own
            // overtimeStartsAfter wins, else its fullDayHours, else the global setting — this
            // report previously stopped at the global overtimeStartsAfter and never considered
            // fullDayHours at all, drifting from every write path whenever a project set
            // fullDayHours without also setting an explicit overtimeStartsAfter override.
            let otLimit = globalOvertimeStartsAfter;
            if (projOvertimeStartsAfter !== null && projOvertimeStartsAfter !== undefined) otLimit = Number(projOvertimeStartsAfter);
            else if (projFullDayHours !== null && projFullDayHours !== undefined) otLimit = Number(projFullDayHours);

            const dayName = format(new Date(dateValue), "EEEE");
            const isWeekend = weekendDays.includes(dayName);
            // A manually-flagged holiday (dtl.isHoliday / operatorIsHoliday) is a fact about that
            // specific day, not a policy setting — unlike weekend classification, which this
            // report intentionally re-derives from the CURRENT weekendTreatedAs setting, a real
            // holiday always routes to holidayHours regardless of what day of the week it falls
            // on or what the weekend setting currently says.
            const isHoliday = !!isHolidayFlag;
            const effectiveWeekendTreatedAs = isHoliday ? "HOLIDAY" : weekendTreatedAs;

            const { regularHours, overtimeHours, holidayHours } = splitOperatorHours(workedHours, { isWeekend: isHoliday || isWeekend, weekendTreatedAs: effectiveWeekendTreatedAs, otLimit });
            return { regularHours, overtimeHours, holidayHours, isWeekend };
        };

        const shiftLabel = (row) =>
            row.isTimedShift
                ? `${format(new Date(row.shiftStartAt), "hh:mm a")} (${row.workedHours.toFixed(1)}h)`
                : `Full Day (${row.workedHours.toFixed(1)}h)`;

        const computedRows = (rawRows || []).map((r) => {
            const workedHours = parseFloat(r.workedHours || 0);
            // A VEHICLE row's own isHoliday always describes the vehicle (never holiday, by
            // design — vehicles have no overtime/holiday concept), so the riding operator's
            // real holiday flag lives in operatorIsHoliday instead; every other blockType uses
            // its own isHoliday directly.
            const rowIsHoliday = r.blockType === "VEHICLE" ? r.operatorIsHoliday : r.isHoliday;
            // Prefer the buckets and rate stamped on the log at generation time (what timesheets
            // and invoices bill from); re-derive from today's settings / today's rate only for
            // legacy rows where those columns are NULL.
            const ridingOperator = r.blockType === "VEHICLE";
            const live = computeHourSplit(workedHours, r.date, r.projFullDayHours, r.projOvertimeStartsAfter, rowIsHoliday);
            const stored = getStoredHourBuckets({ ...r, workedHours }, { ridingOperator });
            const buckets = stored || live;
            const isWeekend = r.isWeekend === null || r.isWeekend === undefined ? live.isWeekend : !!r.isWeekend;
            const rate = getRowHourlyRate(r, { ridingOperator, liveRate: hourlyRate });
            const cost = estimateCost(buckets.regularHours, buckets.overtimeHours, buckets.holidayHours, rate);
            return { ...r, workedHours, regularHours: buckets.regularHours, overtimeHours: buckets.overtimeHours, holidayHours: buckets.holidayHours, isWeekend, cost };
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
                    cost: 0,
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
            g.cost += r.cost;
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
                estimatedCost: g.cost,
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
        let summaryRegular = 0, summaryOvertime = 0, summaryHoliday = 0, summaryWorked = 0, summaryCost = 0;
        for (const r of computedRows) {
            summaryDates.add(toDateKey(r.date));
            summaryAssignmentIds.add(r.assignmentId);
            if (r.projectId) summaryProjectIds.add(r.projectId);
            summaryRegular += r.regularHours;
            summaryOvertime += r.overtimeHours;
            summaryHoliday += r.holidayHours;
            summaryWorked += r.workedHours;
            summaryCost += r.cost;
        }
        const summary = {
            daysWorked: summaryDates.size,
            totalAssignments: summaryAssignmentIds.size,
            totalProjects: summaryProjectIds.size,
            regularHours: summaryRegular,
            overtimeHours: summaryOvertime,
            holidayHours: summaryHoliday,
            workedHours: summaryWorked,
            estimatedCost: summaryCost,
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
