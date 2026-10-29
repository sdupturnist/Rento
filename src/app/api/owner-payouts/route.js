import { NextResponse } from "next/server";
import { z } from "zod";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { logActivity } from "@/app/lib/logger";
import { AppError } from "@/app/lib/errors";
import { roundMoney } from "@/app/lib/invoice-totals";
import { guardPayouts, generateOwnerCode } from "@/app/lib/owner-payouts";
import { zodErrorBody } from "@/app/lib/zod-response";

const createSchema = z.object({
    supplierId: z.coerce.number().int().positive(),
    payoutDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Use a YYYY-MM-DD date").transform((s) => s.slice(0, 10)),
    amount: z.coerce.number().positive("Amount must be greater than 0").max(9999999999),
    paymentMode: z.enum(["CASH", "BANK_TRANSFER", "CHEQUE", "ONLINE"]).default("BANK_TRANSFER"),
    reference: z.string().max(191).optional().nullable(),
    notes: z.string().max(2000).optional().nullable(),
    allocations: z.array(z.object({ statementId: z.coerce.number().int().positive(), amount: z.coerce.number().positive() })).min(1, "Allocate the payout to at least one statement"),
});

export async function GET(request) {
    try {
        const g = await guardPayouts("Owner Payouts", "View");
        if (g.error) return g.error;
        const { searchParams } = new URL(request.url);
        const where = ["1 = 1"];
        const params = [];
        const supplierId = Number(searchParams.get("supplierId"));
        if (supplierId) { where.push("p.supplierId = ?"); params.push(supplierId); }
        const [rows] = await dbTenant(
            `SELECT p.*, DATE_FORMAT(p.payoutDate, '%Y-%m-%d') AS payoutDate, s.name AS supplierName, s.supplierCode
             FROM \`owner_payouts\` p JOIN \`suppliers\` s ON s.id = p.supplierId
             WHERE ${where.join(" AND ")} ORDER BY p.payoutDate DESC, p.id DESC LIMIT 500`,
            params
        );
        return NextResponse.json({ payouts: rows });
    } catch (error) {
        console.error("Error fetching owner payouts:", error);
        return NextResponse.json({ message: "Error fetching owner payouts" }, { status: 500 });
    }
}

// One server transaction: lock the statements, check each is APPROVED, belongs to the owner and has enough
// outstanding, then write the payout, its allocations and the statements' paidAmount together.
export async function POST(request) {
    try {
        const g = await guardPayouts("Owner Payouts", "Add");
        if (g.error) return g.error;
        const data = createSchema.parse(await request.json());

        const allocTotal = roundMoney(data.allocations.reduce((s, a) => s + a.amount, 0));
        if (allocTotal !== roundMoney(data.amount)) {
            return NextResponse.json({ message: `Allocated ${allocTotal.toFixed(2)} does not match the payout amount ${roundMoney(data.amount).toFixed(2)}` }, { status: 400 });
        }
        if (new Set(data.allocations.map((a) => a.statementId)).size !== data.allocations.length) {
            return NextResponse.json({ message: "A statement can only appear once per payout" }, { status: 400 });
        }

        let created;
        await withTenantTransaction(async (tx) => {
            const ids = data.allocations.map((a) => a.statementId).sort((a, b) => a - b); // fixed lock order
            const [locked] = await tx.execute(
                `SELECT id, statementCode, supplierId, status, totalAmount, paidAmount FROM \`owner_statements\`
                 WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY id FOR UPDATE`,
                [...ids]
            );
            const byId = new Map(locked.map((r) => [r.id, r]));
            for (const a of data.allocations) {
                const st = byId.get(a.statementId);
                if (!st || st.supplierId !== data.supplierId) throw new AppError("Statement not found for this owner", 400);
                if (st.status !== "APPROVED") throw new AppError(`Statement ${st.statementCode} is not approved`, 409);
                const outstanding = roundMoney(Number(st.totalAmount) - Number(st.paidAmount));
                if (roundMoney(a.amount) > outstanding) throw new AppError(`Statement ${st.statementCode} has only ${outstanding.toFixed(2)} outstanding`, 409);
            }
            const payoutCode = await generateOwnerCode(tx, "OWNER_PAYOUT");
            const [res] = await tx.execute(
                `INSERT INTO \`owner_payouts\` (payoutCode, supplierId, payoutDate, amount, paymentMode, reference, notes, status, createdBy, createdAt, updatedAt)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'POSTED', ?, NOW(3), NOW(3))`,
                [payoutCode, data.supplierId, data.payoutDate, roundMoney(data.amount), data.paymentMode, data.reference || null, data.notes || null, g.session.userId ?? null]
            );
            for (const a of data.allocations) {
                await tx.execute("INSERT INTO `owner_payout_allocations` (payoutId, statementId, amount) VALUES (?, ?, ?)", [res.insertId, a.statementId, roundMoney(a.amount)]);
                await tx.execute("UPDATE `owner_statements` SET paidAmount = paidAmount + ? WHERE id = ?", [roundMoney(a.amount), a.statementId]);
            }
            const [rows] = await tx.execute("SELECT * FROM `owner_payouts` WHERE id = ?", [res.insertId]);
            created = rows[0];
        });
        await logActivity("OWNER_PAYOUT", created.id, "CREATE", `Recorded owner payout ${created.payoutCode} of ${created.amount}`);
        return NextResponse.json(created, { status: 201 });
    } catch (error) {
        if (error instanceof z.ZodError) return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        if (error instanceof AppError) return NextResponse.json({ message: error.message }, { status: error.status });
        console.error("Error creating owner payout:", error);
        return NextResponse.json({ message: "Error creating owner payout" }, { status: 500 });
    }
}
