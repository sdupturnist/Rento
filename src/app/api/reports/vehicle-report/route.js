import { NextResponse } from "next/server";
import { format } from "date-fns";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { ensureDailyTimeLogColumns } from "@/app/lib/daily-time-log-columns";
import { effectiveRentType, toHourlyRate, normalizeMonthlyRateBasis } from "@/app/lib/rent-type-snapshot";

export async function GET(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const hasPermission = await verifySessionPermission(session, "Reports", "View");
        if (!hasPermission) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        // Timed-shift columns (isTimedShift/shiftStartAt) are lazily migrated onto
        // daily_time_logs the first time a route that needs them runs (see daily-time-log-columns.js).
        await ensureDailyTimeLogColumns();

        const { searchParams } = new URL(request.url);
        const vehicleId = searchParams.get("vehicleId");
        const dateFromParam = searchParams.get("dateFrom");
        const dateToParam = searchParams.get("dateTo");
        const isDaily = searchParams.get("reportType") === "daily";

        if (!vehicleId) {
            return NextResponse.json({ message: "vehicleId is required" }, { status: 400 });
        }
        const vId = parseInt(vehicleId);

        // No date filter means "all time" — only apply a WHERE clause when a bound is given.
        const rawFrom = dateFromParam ? dateFromParam.substring(0, 10) : null;
        const rawTo = dateToParam ? dateToParam.substring(0, 10) : null;
        const dateParams = [];
        let dateWhere = "";
        if (rawFrom) { dateWhere += " AND dtl.date >= ?"; dateParams.push(`${rawFrom} 00:00:00`); }
        if (rawTo) { dateWhere += " AND dtl.date <= ?"; dateParams.push(`${rawTo} 23:59:59.999`); }

        // 1. Vehicle profile
        const [[vehicleRow]] = await dbTenant(
            `
            SELECT v.id, v.vehicleCode, v.regNo, v.status, v.baseRentType, v.baseRentAmount, v.defaultRentCycle,
                   vt.name as vehicleType_name
            FROM \`vehicles\` v
            LEFT JOIN \`vehicle_types\` vt ON vt.id = v.typeId
            WHERE v.id = ?
            LIMIT 1
        `,
            [vId]
        );

        if (!vehicleRow) {
            return NextResponse.json({ message: "Vehicle not found" }, { status: 404 });
        }

        const baseRentAmount = parseFloat(vehicleRow.baseRentAmount || 0);
        const baseRentType = vehicleRow.baseRentType;
        const defaultRentCycle = vehicleRow.defaultRentCycle;

        // fullDayHours feeds both the hourly-rate derivation for DAILY/MONTHLY-rated vehicles and
        // the "short day still bills a full day" DAILY-cycle billing rule below — same company-wide
        // default every other billing route falls back to, with a per-project override
        // (projFullDayHours) taking priority per row.
        const [[companySettingsRow]] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
        // This report prices raw logs (no timesheet to read a frozen basis from), so it uses the live basis.
        const monthlyRateBasis = normalizeMonthlyRateBasis(companySettingsRow?.monthlyRateBasis);
        const globalFullDayHours = Number(companySettingsRow?.fullDayHours || 8);

        const vehicle = {
            id: vehicleRow.id,
            vehicleCode: vehicleRow.vehicleCode,
            regNo: vehicleRow.regNo,
            status: vehicleRow.status,
            vehicleType: vehicleRow.vehicleType_name || null,
            baseRentType,
            baseRentAmount,
            defaultRentCycle,
        };

        // 2. Every raw daily_time_logs VEHICLE-block row for this vehicle — a vehicle only accrues
        //    rent on its own VEHICLE block rows (see timesheet-helpers.js aggregateLogsIntoLines),
        //    never on an OPERATOR/MATERIAL/LABOUR row that merely references the same vehicleId.
        const [rawRows] = await dbTenant(
            `
            SELECT dtl.assignmentId, dtl.date, dtl.workedHours, dtl.detourBlockId, dtl.assignmentBlockId,
                   dtl.isTimedShift, dtl.shiftStartAt, dtl.rateSnapshot, dtl.rentTypeSnapshot,
                   a.assignmentCode, a.isInternal, a.status as assignmentStatus,
                   a.billingCycle as assignment_billingCycle, ab.billingCycle as block_billingCycle,
                   p.id as projectId, p.projectCode, p.name as projectName, p.fullDayHours as projFullDayHours,
                   c.id as customerId, c.companyName,
                   o.name as operatorName
            FROM \`daily_time_logs\` dtl
            LEFT JOIN \`assignments\` a ON a.id = dtl.assignmentId
            LEFT JOIN \`assignment_blocks\` ab ON ab.id = dtl.assignmentBlockId
            LEFT JOIN \`projects\` p ON p.id = dtl.projectId
            LEFT JOIN \`customers\` c ON c.id = dtl.customerId
            LEFT JOIN \`operators\` o ON o.id = dtl.operatorId
            WHERE dtl.vehicleId = ? AND dtl.blockType = 'VEHICLE' ${dateWhere}
            ORDER BY dtl.date ASC, dtl.assignmentId ASC
        `,
            [vId, ...dateParams]
        );

        const toDateKey = (d) => format(new Date(d), "yyyy-MM-dd");

        // Cost for one worked-hours row, using the exact rule timesheet-helpers.js applies to
        // VEHICLE blocks: no overtime or holiday premium — every hour bills at the same rate
        // regardless of weekday/weekend/holiday (see aggregateLogsIntoLines: "weekday and weekend
        // behave identically — no overtime, just worked hours x rate"). The DAILY-billing-cycle
        // "short day still bills a full day's rent" rule is applied per row (each row is already
        // one vehicle's log for one day/shift, the same atomic unit aggregateLogsIntoLines bills),
        // not summed across the whole assignment first.
        const computeRow = (r) => {
            const workedHours = parseFloat(r.workedHours || 0);

            const fullDayHours = Number(r.projFullDayHours) > 0 ? Number(r.projFullDayHours) : globalFullDayHours;
            // Prefer the rate captured on the DTL row at log-creation time (rateSnapshot) so a
            // later rent change doesn't retroactively alter historical billing.
            const rawRate = Number(r.rateSnapshot ?? baseRentAmount);
            // The unit rateSnapshot was captured in (rentTypeSnapshot); falls back to the vehicle's
            // CURRENT baseRentType only for rows that predate the column.
            const vHourlyRate = toHourlyRate(rawRate, effectiveRentType({ rateSnapshot: r.rateSnapshot, rentTypeSnapshot: r.rentTypeSnapshot, currentRentType: baseRentType }), fullDayHours, { monthlyRateBasis, date: r.date });

            // Block override wins if set; otherwise the assignment's own billingCycle, else the
            // vehicle's master-record default.
            const effectiveCycle = r.block_billingCycle || r.assignment_billingCycle || defaultRentCycle;
            let cost = 0;
            if (workedHours === 0) {
                cost = 0;
            } else if (effectiveCycle === "DAILY") {
                const dailyRate = vHourlyRate * fullDayHours;
                cost = workedHours <= fullDayHours ? dailyRate : dailyRate + (workedHours - fullDayHours) * vHourlyRate;
            } else {
                cost = workedHours * vHourlyRate;
            }

            return { ...r, workedHours, cost };
        };

        const computedRows = (rawRows || []).map(computeRow);

        const shiftLabel = (row) =>
            row.isTimedShift
                ? `${format(new Date(row.shiftStartAt), "hh:mm a")} (${row.workedHours.toFixed(1)}h)`
                : `Full Day (${row.workedHours.toFixed(1)}h)`;

        // 3. Group into one row per assignment ("period" mode) or per assignment+date ("daily"
        //    mode). Map insertion order follows the query's date-ASC order, so each key's first
        //    insertion happens at its earliest date.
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
                    project: r.projectId ? { id: r.projectId, projectCode: r.projectCode, name: r.projectName } : null,
                    customer: r.customerId ? { id: r.customerId, companyName: r.companyName } : null,
                    operatorNames: new Set(),
                    dates: new Set(),
                    hasDetour: false,
                    timedDates: new Set(),
                    shifts: [],
                    workedHours: 0,
                    estimatedCost: 0,
                    date: isDaily ? dateKey : undefined,
                };
                groups.set(key, g);
            }
            if (r.operatorName) g.operatorNames.add(r.operatorName);
            g.dates.add(dateKey);
            g.workedHours += r.workedHours;
            g.estimatedCost += r.cost;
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
                project: g.project,
                customer: g.customer,
                operatorNames: Array.from(g.operatorNames),
                isDetour: g.hasDetour,
                hasTimedShift: timedCount > 0,
                workedHours: g.workedHours,
                estimatedCost: g.estimatedCost,
            };
            if (isDaily) {
                return { ...base, date: `${g.date} 00:00:00`, shiftLabel: g.shifts.join(" + ") };
            }
            // A Period-mode row can span days that were timed shifts and days that were full-day
            // bookings — spell out the count on each side rather than leave the reader to guess.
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

        // 4. Vehicle-wide summary — a distinct-date Set over every raw row (not a sum of the
        //    per-assignment groups above), so overlapping dates across assignments aren't
        //    double-counted in daysWorked.
        const summaryDates = new Set();
        const summaryAssignmentIds = new Set();
        const summaryProjectIds = new Set();
        let summaryWorked = 0, summaryCost = 0;
        for (const r of computedRows) {
            summaryDates.add(toDateKey(r.date));
            summaryAssignmentIds.add(r.assignmentId);
            if (r.projectId) summaryProjectIds.add(r.projectId);
            summaryWorked += r.workedHours;
            summaryCost += r.cost;
        }
        const summary = {
            daysWorked: summaryDates.size,
            totalAssignments: summaryAssignmentIds.size,
            totalProjects: summaryProjectIds.size,
            workedHours: summaryWorked,
            estimatedCost: summaryCost,
        };

        return NextResponse.json({
            vehicle,
            period: { startDate: rawFrom, endDate: rawTo },
            summary,
            assignments,
        });
    } catch (error) {
        console.error("Error fetching vehicle report:", error);
        return NextResponse.json({ message: "Error fetching vehicle report" }, { status: 500 });
    }
}
