import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { validateMaintenanceCost } from "@/app/lib/maintenance-utils";
import { logActivity } from "@/app/lib/logger";
import { maintenanceNeedsConflictCheck, maintenanceConflictWindow, findMaintenanceAssignmentConflict, maintenanceConflictMessage } from "@/app/lib/maintenance-conflicts";
import { maintenanceInputError } from "@/app/lib/field-limits";
import { ensureExpenseVatColumns } from "@/app/lib/expense-vat-columns";
import { loadVatContext, buildVatColumns, buildSupplierColumns, vatInputError } from "@/app/lib/expense-vat";

export async function GET(request, { params }) {
    try {
        const session = await getSession();
        if (!session)
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canView = await verifySessionPermission(session, "Maintenance", "View");
        if (!canView)
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const { id } = await params;
        const [rows] = await dbTenant(`
            SELECT m.*,
                   v.id as vehicle_id, v.vehicleCode, v.ownership,
                   vt.name as vehicleType_name,
                   mt.id as maintenanceType_id, mt.name as maintenanceType_name
            FROM \`maintenances\` m
            LEFT JOIN \`vehicles\` v ON v.id = m.vehicleId
            LEFT JOIN \`vehicle_types\` vt ON vt.id = v.typeId
            LEFT JOIN \`maintenance_types\` mt ON mt.id = m.maintenanceTypeId
            WHERE m.id = ? LIMIT 1
        `, [parseInt(id)]);

        if (!rows || rows.length === 0)
            return NextResponse.json({ message: "Maintenance not found" }, { status: 404 });

        const row = rows[0];
        return NextResponse.json({
            ...row,
            vehicle: { id: row.vehicle_id, vehicleCode: row.vehicleCode, ownership: row.ownership, vehicleType: { name: row.vehicleType_name } },
            maintenanceType: { id: row.maintenanceType_id, name: row.maintenanceType_name },
        });
    } catch (error) {
        console.error("Error fetching maintenance:", error);
        return NextResponse.json({ message: "Error fetching maintenance" }, { status: 500 });
    }
}

export async function PUT(request, { params }) {
    try {
        const session = await getSession();
        if (!session)
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Maintenance", "Edit");
        if (!canEdit)
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        await ensureExpenseVatColumns();
        const body = await request.json();
        const { maintenanceTypeId, description, startDate, endDate, amount, status } = body;
        const { id } = await params;
        const maintenanceId = parseInt(id);
        const inputError = maintenanceInputError({ description, startDate, endDate, amount }) || vatInputError(body);
        if (inputError)
            return NextResponse.json({ message: inputError }, { status: 400 });

        // Fetch existing with vehicle ownership
        const [existRows] = await dbTenant(`
            SELECT m.*, v.ownership FROM \`maintenances\` m
            LEFT JOIN \`vehicles\` v ON v.id = m.vehicleId
            WHERE m.id = ? LIMIT 1
        `, [maintenanceId]);

        if (!existRows || existRows.length === 0)
            return NextResponse.json({ message: "Maintenance not found" }, { status: 404 });

        const existing = existRows[0];
        const supplier = await buildSupplierColumns(body);
        if (supplier.error) return NextResponse.json({ message: supplier.error }, { status: 400 });

        // Validate cost
        const costValidation = validateMaintenanceCost(existing.ownership, amount);
        if (!costValidation.valid)
            return NextResponse.json({ message: costValidation.error }, { status: 400 });

        // Same maintenance-vs-assignment rule as creating one: a live (scheduled/in-progress)
        // record may not take a vehicle out of service while an assignment block holds it.
        const nextEndDate = endDate
            ? new Date(endDate)
            : (status === "COMPLETED" ? (existing.endDate || new Date()) : null);
        const nextRecord = {
            status: status !== undefined ? status : existing.status,
            startDate: startDate !== undefined ? new Date(startDate) : existing.startDate,
            endDate: nextEndDate,
        };
        if (maintenanceNeedsConflictCheck(existing, nextRecord)) {
            const win = maintenanceConflictWindow(nextRecord);
            const conflict = win && await findMaintenanceAssignmentConflict(existing.vehicleId, win.start, win.end);
            if (conflict)
                return NextResponse.json({ message: maintenanceConflictMessage(conflict) }, { status: 400 });
        }

        const fields = [];
        const values = [];
        if (maintenanceTypeId !== undefined) { fields.push("maintenanceTypeId = ?"); values.push(parseInt(maintenanceTypeId)); }
        if (description !== undefined) { fields.push("description = ?"); values.push(description); }
        if (startDate !== undefined) { fields.push("startDate = ?"); values.push(new Date(startDate)); }
        // Completing without an explicit end date must still stamp one -- a COMPLETED
        // record with a NULL endDate is invisible to the routine-maintenance reminder,
        // which computes the next-due baseline from MAX(endDate) of COMPLETED records.
        const effectiveEndDate = endDate
            ? new Date(endDate)
            : (status === "COMPLETED" ? (existing.endDate || new Date()) : null);
        fields.push("endDate = ?"); values.push(effectiveEndDate);
        if (amount !== undefined) { fields.push("amount = ?"); values.push(amount ? parseFloat(amount) : null); }
        if (status !== undefined) { fields.push("status = ?"); values.push(status); }
        // Amount, VAT and supplier travel together: any of them changing recomputes the stored VAT and gross total.
        const touchesVat = amount !== undefined || ["vatApplicable", "vatAmount"].some((k) => body[k] !== undefined);
        if (touchesVat) {
            const vat = buildVatColumns({ amount: amount !== undefined ? (amount ? parseFloat(amount) : 0) : undefined, body, existing, ctx: await loadVatContext() });
            fields.push("vatApplicable = ?", "vatPercentage = ?", "vatAmount = ?", "totalAmount = ?");
            values.push(vat.vatApplicable, vat.vatPercentage, vat.vatAmount, vat.totalAmount);
        }
        for (const [k, v] of Object.entries(supplier.columns)) { fields.push(`${k} = ?`); values.push(v); }
        fields.push("updatedAt = NOW()");

        await dbTenant(`UPDATE \`maintenances\` SET ${fields.join(", ")} WHERE id = ?`, [...values, maintenanceId]);

        if (status === "IN_PROGRESS") {
            await dbTenant(
                `UPDATE \`vehicles\` SET status = 'UNDER_MAINTENANCE', updatedAt = NOW() WHERE id = ?`,
                [existing.vehicleId]
            );
        } else if (status !== undefined && existing.status === "IN_PROGRESS") {
            // Moving away from IN_PROGRESS (completed/cancelled/rescheduled) — release the
            // vehicle back to ACTIVE, unless another maintenance on it is still IN_PROGRESS.
            // Only a vehicle still marked UNDER_MAINTENANCE is released: one someone has since
            // set to INACTIVE (or any other status) is left exactly as it is.
            const [[{ count }]] = await dbTenant(
                `SELECT COUNT(*) as count FROM \`maintenances\` WHERE vehicleId = ? AND status = 'IN_PROGRESS' AND id != ?`,
                [existing.vehicleId, maintenanceId]
            );
            if (count === 0) {
                await dbTenant(
                    `UPDATE \`vehicles\` SET status = 'ACTIVE', updatedAt = NOW() WHERE id = ? AND status = 'UNDER_MAINTENANCE'`,
                    [existing.vehicleId]
                );
            }
        }

        const [updRows] = await dbTenant(`
            SELECT m.*, v.vehicleCode, v.ownership, mt.name as maintenanceType_name
            FROM \`maintenances\` m
            LEFT JOIN \`vehicles\` v ON v.id = m.vehicleId
            LEFT JOIN \`maintenance_types\` mt ON mt.id = m.maintenanceTypeId
            WHERE m.id = ? LIMIT 1
        `, [maintenanceId]);
        const upd = updRows[0];

        await logActivity("MAINTENANCE", maintenanceId, "UPDATE", `Maintenance ${upd.maintenanceCode} updated`);
        return NextResponse.json({
            ...upd,
            vehicle: { vehicleCode: upd.vehicleCode, ownership: upd.ownership },
            maintenanceType: { name: upd.maintenanceType_name },
        });
    } catch (error) {
        console.error("Error updating maintenance:", error);
        return NextResponse.json({ message: "Error updating maintenance" }, { status: 500 });
    }
}

export async function DELETE(request, { params }) {
    try {
        const session = await getSession();
        if (!session)
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canDelete = await verifySessionPermission(session, "Maintenance", "Delete");
        if (!canDelete)
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const { id } = await params;
        const maintenanceId = parseInt(id);

        const [rows] = await dbTenant(`SELECT id, vehicleId, status FROM \`maintenances\` WHERE id = ? LIMIT 1`, [maintenanceId]);
        if (!rows || rows.length === 0)
            return NextResponse.json({ message: "Maintenance not found" }, { status: 404 });
        const existing = rows[0];

        await dbTenant(`DELETE FROM \`maintenances\` WHERE id = ?`, [maintenanceId]);

        if (existing.status === "IN_PROGRESS") {
            // Deleting the record that was holding the vehicle in maintenance — release it back
            // to ACTIVE, unless another maintenance on it is still IN_PROGRESS.
            const [[{ count }]] = await dbTenant(
                `SELECT COUNT(*) as count FROM \`maintenances\` WHERE vehicleId = ? AND status = 'IN_PROGRESS'`,
                [existing.vehicleId]
            );
            if (count === 0) {
                await dbTenant(
                    `UPDATE \`vehicles\` SET status = 'ACTIVE', updatedAt = NOW() WHERE id = ? AND status = 'UNDER_MAINTENANCE'`,
                    [existing.vehicleId]
                );
            }
        }

        await logActivity("MAINTENANCE", maintenanceId, "DELETE", `Maintenance ID ${id} deleted`);
        return NextResponse.json({ message: "Maintenance deleted successfully" });
    } catch (error) {
        console.error("Error deleting maintenance:", error);
        return NextResponse.json({ message: "Error deleting maintenance" }, { status: 500 });
    }
}
