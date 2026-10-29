import { NextResponse } from "next/server";
import { z } from "zod";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { logActivity } from "@/app/lib/logger";
import { guardPayouts, generateOwnerCode } from "@/app/lib/owner-payouts";
import { supplierSchema, supplierValues } from "@/app/lib/supplier-schema";
import { zodErrorBody } from "@/app/lib/zod-response";
import { escapeLike } from "@/app/lib/sql-like";

export async function GET(request) {
    try {
        const g = await guardPayouts("Suppliers", "View");
        if (g.error) return g.error;
        const { searchParams } = new URL(request.url);
        const search = (searchParams.get("search") || "").trim();
        const status = searchParams.get("status");
        const onlyActive = searchParams.get("active") === "1";
        const onlyOwners = searchParams.get("owners") === "1";

        const where = ["1 = 1"];
        const params = [];
        if (search) {
            where.push("(s.name LIKE ? OR s.company LIKE ? OR s.supplierCode LIKE ? OR s.trn LIKE ?)");
            const like = `%${escapeLike(search)}%`;
            params.push(like, like, like, like);
        }
        if (status === "ACTIVE" || status === "INACTIVE") { where.push("s.status = ?"); params.push(status); }
        if (onlyActive) where.push("s.status = 'ACTIVE'");
        if (onlyOwners) where.push("s.isVehicleOwner = 1");

        const [rows] = await dbTenant(
            `SELECT s.*,
                (SELECT COUNT(*) FROM \`vehicles\` v WHERE v.supplierId = s.id) AS vehicleCount,
                (SELECT COALESCE(SUM(os.totalAmount), 0) FROM \`owner_statements\` os WHERE os.supplierId = s.id AND os.status = 'APPROVED') AS approvedTotal,
                (SELECT COALESCE(SUM(os.paidAmount), 0) FROM \`owner_statements\` os WHERE os.supplierId = s.id AND os.status = 'APPROVED') AS paidTotal
             FROM \`suppliers\` s WHERE ${where.join(" AND ")} ORDER BY s.name ASC`,
            params
        );
        return NextResponse.json({ suppliers: rows.map((r) => ({ ...r, balance: Number(r.approvedTotal) - Number(r.paidTotal) })) });
    } catch (error) {
        console.error("Error fetching suppliers:", error);
        return NextResponse.json({ message: "Error fetching suppliers" }, { status: 500 });
    }
}

export async function POST(request) {
    try {
        const g = await guardPayouts("Suppliers", "Add");
        if (g.error) return g.error;
        const data = supplierSchema.parse(await request.json());

        let created;
        await withTenantTransaction(async (tx) => {
            const supplierCode = await generateOwnerCode(tx, "SUPPLIER");
            const [res] = await tx.execute(
                `INSERT INTO \`suppliers\`
                 (supplierCode, name, company, trn, contact, email, address, bankName, bankAccount, iban, paymentTermsDays, isVehicleOwner, status,
                  payoutMethod, payoutRateType, payoutRate, payoutPercentage, payoutMonthlyAmount, notes, createdAt, updatedAt)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(3), NOW(3))`,
                [supplierCode, ...supplierValues(data)]
            );
            const [rows] = await tx.execute("SELECT * FROM `suppliers` WHERE id = ?", [res.insertId]);
            created = rows[0];
        });
        await logActivity("SUPPLIER", created.id, "CREATE", `Created owner/supplier ${created.supplierCode} (${created.name})`);
        return NextResponse.json(created, { status: 201 });
    } catch (error) {
        if (error instanceof z.ZodError) return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        console.error("Error creating supplier:", error);
        return NextResponse.json({ message: "Error creating supplier" }, { status: 500 });
    }
}
