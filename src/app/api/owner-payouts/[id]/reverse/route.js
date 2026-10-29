import { NextResponse } from "next/server";
import { z } from "zod";
import { withTenantTransaction } from "@/app/lib/db";
import { logActivity } from "@/app/lib/logger";
import { AppError } from "@/app/lib/errors";
import { guardPayouts } from "@/app/lib/owner-payouts";
import { zodErrorBody } from "@/app/lib/zod-response";

const schema = z.object({ reason: z.string().trim().min(1, "A reason is required").max(255) });

// A posted payout is never hard-deleted: reversing marks it REVERSED and gives the money back to the statements.
export async function POST(request, { params }) {
    try {
        const g = await guardPayouts("Owner Payouts", "Edit");
        if (g.error) return g.error;
        const { id } = await params;
        const { reason } = schema.parse(await request.json());
        let code;
        await withTenantTransaction(async (tx) => {
            const [rows] = await tx.execute("SELECT * FROM `owner_payouts` WHERE id = ? FOR UPDATE", [Number(id)]);
            const payout = rows[0];
            if (!payout) throw new AppError("Payout not found", 404);
            if (payout.status === "REVERSED") throw new AppError("Payout is already reversed", 409);
            code = payout.payoutCode;
            const [allocs] = await tx.execute("SELECT statementId, amount FROM `owner_payout_allocations` WHERE payoutId = ? ORDER BY statementId", [payout.id]);
            for (const a of allocs) {
                await tx.execute("SELECT id FROM `owner_statements` WHERE id = ? FOR UPDATE", [a.statementId]);
                await tx.execute("UPDATE `owner_statements` SET paidAmount = GREATEST(paidAmount - ?, 0) WHERE id = ?", [a.amount, a.statementId]);
            }
            await tx.execute("UPDATE `owner_payouts` SET status = 'REVERSED', reversedAt = NOW(3), reversalReason = ? WHERE id = ?", [reason, payout.id]);
        });
        await logActivity("OWNER_PAYOUT", Number(id), "REVERSE", `Reversed owner payout ${code}: ${reason}`);
        return NextResponse.json({ message: "Reversed" });
    } catch (error) {
        if (error instanceof z.ZodError) return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        if (error instanceof AppError) return NextResponse.json({ message: error.message }, { status: error.status });
        console.error("Error reversing owner payout:", error);
        return NextResponse.json({ message: "Error reversing owner payout" }, { status: 500 });
    }
}
