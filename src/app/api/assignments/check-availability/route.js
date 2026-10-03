import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import {
    checkVehicleAvailability,
    checkOperatorAvailability,
    checkMaterialAvailability,
    checkLabourAvailability,
    checkLabourPersonAvailability,
} from "@/app/lib/availability";
import { dbTenant } from "@/app/lib/db";
import { ensureAssignmentBlockShiftColumns } from "@/app/lib/assignment-block-columns";
import { zodErrorBody } from "@/app/lib/zod-response";

const schema = z.object({
    vehicleId: z.coerce.number().nullable().optional(),
    operatorId: z.coerce.number().nullable().optional(),
    materialId: z.coerce.number().nullable().optional(),
    labourTypeId: z.coerce.number().nullable().optional(),
    quantity: z.coerce.number().nullable().optional(),
    startDate: z.coerce.date(),
    endDate: z.coerce.date(),
    includeWeekends: z.coerce.boolean().default(true),
    excludeAssignmentId: z.coerce.number().nullable().optional(),
    isTimedShift: z.coerce.boolean().default(false),
    shiftStartTime: z.string().nullable().optional(),
    shiftDurationHours: z.coerce.number().nullable().optional(),
});

export async function POST(request) {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

    const canView = await verifySessionPermission(session, "Assignment", "List View");
    if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    try {
        await ensureAssignmentBlockShiftColumns();
        const body = await request.json();
        const data = schema.parse(body);
        const result = {};
        const shiftOptions = data.isTimedShift
            ? { shiftStartTime: data.shiftStartTime, shiftDurationHours: data.shiftDurationHours }
            : null;

        if (data.vehicleId) {
            const check = await checkVehicleAvailability(
                data.vehicleId, data.startDate, data.endDate,
                data.includeWeekends, data.excludeAssignmentId, shiftOptions
            );
            result.vehicleAvailable = check.available;
            result.vehicleConflicts = check.conflicts;
        }

        if (data.operatorId) {
            const check = await checkOperatorAvailability(
                data.operatorId, data.startDate, data.endDate,
                data.includeWeekends, data.excludeAssignmentId, shiftOptions
            );
            result.operatorAvailable = check.available;
            result.operatorConflicts = check.conflicts;
        }

        if (data.materialId && data.quantity) {
            const check = await checkMaterialAvailability(
                data.materialId, data.startDate, data.endDate,
                data.quantity, data.excludeAssignmentId
            );
            result.materialAvailable = check.available;
            result.materialAvailableQty = check.availableQuantity;
            result.materialTotalQty = check.totalQuantity;
            result.materialCommittedQty = check.committedQuantity;
        }

        let labourIsPerson = false;
        if (data.labourTypeId) {
            const [lm] = await dbTenant("SELECT labourMode FROM `labours` WHERE id = ? LIMIT 1", [data.labourTypeId]);
            labourIsPerson = lm?.[0]?.labourMode === "PERSON";
        }

        if (data.labourTypeId && labourIsPerson) {
            const check = await checkLabourPersonAvailability(
                data.labourTypeId, data.startDate, data.endDate,
                data.includeWeekends, data.excludeAssignmentId, shiftOptions
            );
            result.labourPerson = true;
            result.labourAvailable = check.available;
            result.labourConflicts = check.conflicts;
        } else if (data.labourTypeId && data.quantity) {
            const check = await checkLabourAvailability(
                data.labourTypeId, data.startDate, data.endDate,
                data.quantity, data.excludeAssignmentId
            );
            result.labourAvailable = check.available;
            result.labourAvailableQty = check.availableQuantity;
            result.labourTotalQty = check.totalQuantity;
            result.labourCommittedQty = check.committedQuantity;
        }

        return NextResponse.json(result);
    } catch (error) {
        if (error instanceof z.ZodError) {
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        }
        console.error("check-availability error:", error);
        return NextResponse.json({ message: "Error checking availability" }, { status: 500 });
    }
}
