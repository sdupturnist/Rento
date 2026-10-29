import { NextResponse } from "next/server";
import { z } from "zod";
import { dbTenant } from "@/app/lib/db";
import { logActivity } from "@/app/lib/logger";
import { guardPayouts } from "@/app/lib/owner-payouts";
import { supplierSchema, supplierValues } from "@/app/lib/supplier-schema";
import { zodErrorBody } from "@/app/lib/zod-response";
import { usageConflictResponse } from "@/app/lib/entity-usage";

export async function GET(_request, { params }) {
    try {
        const g = await guardPayouts("Suppliers", "View");
        if (g.error) return g.error;
        const { id } = await params;
        const [[supplier]] = await dbTenant("SELECT * FROM `suppliers` WHERE id = ?", [Number(id)]);
        if (!supplier) return NextResponse.json({ message: "Owner not found" }, { status: 404 });
        const [vehicles] = await dbTenant(
            "SELECT id, vehicleCode, regNo, status, payoutMethod FROM `vehicles` WHERE supplierId = ? ORDER BY vehicleCode",
            [supplier.id]
        );
        const [[totals]] = await dbTenant(
            `SELECT COALESCE(SUM(totalAmount),0) AS approvedTotal, COALESCE(SUM(paidAmount),0) AS paidTotal
             FROM \`owner_statements\` WHERE supplierId = ? AND status = 'APPROVED'`,
            [supplier.id]
        );
        return NextResponse.json({
            ...supplier, vehicles,
            approvedTotal: Number(totals.approvedTotal), paidTotal: Number(totals.paidTotal),
            balance: Number(totals.approvedTotal) - Number(totals.paidTotal),
        });
    } catch (error) {
        console.error("Error fetching supplier:", error);
        return NextResponse.json({ message: "Error fetching supplier" }, { status: 500 });
    }
}

export async function PUT(request, { params }) {
    try {
        const g = await guardPayouts("Suppliers", "Edit");
        if (g.error) return g.error;
        const { id } = await params;
        const data = supplierSchema.parse(await request.json());
        const [res] = await dbTenant(
            `UPDATE \`suppliers\` SET name = ?, company = ?, trn = ?, contact = ?, email = ?, address = ?, bankName = ?, bankAccount = ?, iban = ?,
                paymentTermsDays = ?, isVehicleOwner = ?, status = ?, payoutMethod = ?, payoutRateType = ?, payoutRate = ?, payoutPercentage = ?,
                payoutMonthlyAmount = ?, notes = ?, updatedAt = NOW(3)
             WHERE id = ?`,
            [...supplierValues(data), Number(id)]
        );
        if (!res.affectedRows) return NextResponse.json({ message: "Owner not found" }, { status: 404 });
        await logActivity("SUPPLIER", Number(id), "UPDATE", `Updated owner/supplier ${data.name}`);
        const [[row]] = await dbTenant("SELECT * FROM `suppliers` WHERE id = ?", [Number(id)]);
        return NextResponse.json(row);
    } catch (error) {
        if (error instanceof z.ZodError) return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        console.error("Error updating supplier:", error);
        return NextResponse.json({ message: "Error updating supplier" }, { status: 500 });
    }
}

export async function DELETE(_request, { params }) {
    try {
        const g = await guardPayouts("Suppliers", "Delete");
        if (g.error) return g.error;
        const { id } = await params;
        const [[v]] = await dbTenant("SELECT COUNT(*) AS n FROM `vehicles` WHERE supplierId = ?", [Number(id)]);
        if (v.n > 0) return NextResponse.json({ message: `Cannot delete: ${v.n} vehicle(s) are linked to this owner. Mark it inactive instead.` }, { status: 409 });
        const [res] = await dbTenant("DELETE FROM `suppliers` WHERE id = ?", [Number(id)]);
        if (!res.affectedRows) return NextResponse.json({ message: "Owner not found" }, { status: 404 });
        await logActivity("SUPPLIER", Number(id), "DELETE", "Deleted owner/supplier");
        return NextResponse.json({ message: "Deleted" });
    } catch (error) {
        const conflict = usageConflictResponse(error);
        if (conflict) return conflict;
        console.error("Error deleting supplier:", error);
        return NextResponse.json({ message: "Error deleting supplier" }, { status: 500 });
    }
}
