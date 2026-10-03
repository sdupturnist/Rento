import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { checkVehicleAvailability, checkOperatorAvailability, checkLabourPersonAvailability } from "@/app/lib/availability";
import { dbTenant } from "@/app/lib/db";
import { ensureAssignmentBlockShiftColumns } from "@/app/lib/assignment-block-columns";
import { zodErrorBody } from "@/app/lib/zod-response";

const checkSchema = z.object({
    vehicleId: z.coerce.number().optional(),
    operatorId: z.coerce.number().optional(),
    labourTypeId: z.coerce.number().optional(),
    startDate: z.string(),
    endDate: z.string(),
    includeWeekends: z.coerce.boolean().default(true),
    excludeBlockId: z.number().optional(),
    excludeAssignmentId: z.number().optional(),
    isTimedShift: z.coerce.boolean().default(false),
    shiftStartTime: z.string().nullable().optional(),
    shiftDurationHours: z.coerce.number().nullable().optional(),
});

export async function POST(request) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await verifySessionPermission(session, "Assignment", "List View");
    if (!canView)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    try {
        await ensureAssignmentBlockShiftColumns();
        const body = await request.json();
        const {
            vehicleId, operatorId, labourTypeId, startDate, endDate, includeWeekends, excludeAssignmentId,
            isTimedShift, shiftStartTime, shiftDurationHours,
        } = checkSchema.parse(body);
        const start = new Date(startDate);
        const end = new Date(endDate);

        // This guards the block's overall date RANGE (start <= end), not the shift clock
        // time within a day — a same-day timed shift still has startDate === endDate here,
        // same as a legacy single-day block, so this is unaffected by shift support.
        if (start >= end) {
            return NextResponse.json({ conflict: true, message: "Start date must be before end date." });
        }

        const shiftOptions = isTimedShift ? { shiftStartTime, shiftDurationHours } : null;

        if (vehicleId) {
            const check = await checkVehicleAvailability(vehicleId, start, end, includeWeekends, excludeAssignmentId, shiftOptions);
            if (!check.available) {
                const conf = check.conflicts[0];
                return NextResponse.json({
                    conflict: true,
                    message: conf
                        ? `Vehicle is already assigned to ${conf.customer} from ${new Date(conf.startDate).toDateString()} to ${new Date(conf.endDate).toDateString()}`
                        : "Vehicle is not available during this period",
                });
            }
        }

        if (operatorId) {
            const check = await checkOperatorAvailability(operatorId, start, end, includeWeekends, excludeAssignmentId, shiftOptions);
            if (!check.available) {
                const conf = check.conflicts[0];
                return NextResponse.json({
                    conflict: true,
                    message: conf
                        ? `Operator is already assigned to ${conf.customer} from ${new Date(conf.startDate).toDateString()} to ${new Date(conf.endDate).toDateString()}`
                        : "Operator is not available during this period",
                });
            }
        }

        if (labourTypeId) {
            // Only PERSON-mode labour is a single bookable resource; quantity pools are
            // checked by quantity in /check-availability instead.
            const [lm] = await dbTenant("SELECT labourMode FROM `labours` WHERE id = ? LIMIT 1", [labourTypeId]);
            if (lm?.[0]?.labourMode === "PERSON") {
                const check = await checkLabourPersonAvailability(labourTypeId, start, end, includeWeekends, excludeAssignmentId, shiftOptions);
                if (!check.available) {
                    const conf = check.conflicts[0];
                    return NextResponse.json({
                        conflict: true,
                        message: conf
                            ? `Labourer is already assigned to ${conf.customer} from ${new Date(conf.startDate).toDateString()} to ${new Date(conf.endDate).toDateString()}`
                            : "Labourer is not available during this period",
                    });
                }
            }
        }

        return NextResponse.json({ conflict: false, message: "Available" });
    } catch (error) {
        if (error instanceof z.ZodError) {
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        }
        console.error("Error checking conflict:", error);
        return NextResponse.json({ message: "Error checking conflict" }, { status: 500 });
    }
}
