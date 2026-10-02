import { addDays, format } from "date-fns";
import { splitLabourHours } from "@/app/lib/hour-split";

/**
 * Estimated regular / overtime / holiday hours for ONE person-mode labour block over a date
 * range, used by the invoice preview (no timesheet yet). Walks the days exactly like the
 * auto time-log generator does so the preview agrees with the logs that will be produced:
 *  - a weekend day is skipped unless the block includes weekends,
 *  - a weekend day's hours go to holiday / overtime / regular per `weekendTreatedAs`,
 *  - a timed shift uses its duration, otherwise full-day hours + planned OT,
 *  - planned OT is ignored while the labour OT switch is off (splitLabourHours then also folds
 *    any would-be OT into regular hours).
 * Manually flagged holidays are unknown before logs exist, so they are not reflected here.
 */
export function estimatePersonLabourHours({
    startDate, endDate, fullDayHours, otLimit, plannedOvertimeHours = 0,
    isTimedShift = false, shiftDurationHours = 0, includeWeekends = false,
    weekendDays = [], weekendTreatedAs = "OVERTIME", labourOtEnabled = false,
}) {
    const limit = otLimit ?? fullDayHours;
    const plannedOt = labourOtEnabled ? Number(plannedOvertimeHours || 0) : 0;
    let regularHours = 0, overtimeHours = 0, holidayHours = 0, billedDays = 0;

    for (let d = startDate; d <= endDate; d = addDays(d, 1)) {
        const isWeekend = weekendDays.includes(format(d, "EEEE"));
        if (isWeekend && !includeWeekends) continue;
        const worked = isTimedShift ? Number(shiftDurationHours || 0) : Number(fullDayHours) + plannedOt;
        const split = splitLabourHours(worked, { isWeekend, weekendTreatedAs, otLimit: limit }, labourOtEnabled);
        regularHours += split.regularHours;
        overtimeHours += split.overtimeHours;
        holidayHours += split.holidayHours;
        billedDays += 1;
    }
    return { regularHours, overtimeHours, holidayHours, billedDays };
}
