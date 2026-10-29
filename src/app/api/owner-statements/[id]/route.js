import { NextResponse } from "next/server";
import { z } from "zod";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { logActivity } from "@/app/lib/logger";
import { AppError } from "@/app/lib/errors";
import { guardPayouts, buildStatementLines, insertStatementLines } from "@/app/lib/owner-payouts";
import { zodErrorBody } from "@/app/lib/zod-response";

export async function GET(_request, { params }) {
    try {
        const g = await guardPayouts("Owner Payouts", "View");
        if (g.error) return g.error;
        const { id } = await params;
        const [[statement]] = await dbTenant(
            `SELECT os.*, DATE_FORMAT(os.periodStart, '%Y-%m-%d') AS periodStart, DATE_FORMAT(os.periodEnd, '%Y-%m-%d') AS periodEnd, s.name AS supplierName, s.supplierCode, s.trn AS supplierTrn, s.company AS supplierCompany
             FROM \`owner_statements\` os JOIN \`suppliers\` s ON s.id = os.supplierId
             WHERE os.id = ?`,
            [Number(id)]
        );
        if (!statement) return NextResponse.json({ message: "Statement not found" }, { status: 404 });
        const [lines] = await dbTenant("SELECT * FROM `owner_statement_lines` WHERE statementId = ? ORDER BY id", [statement.id]);
        const [payouts] = await dbTenant(
            `SELECT p.id, p.payoutCode, DATE_FORMAT(p.payoutDate, '%Y-%m-%d') AS payoutDate, p.status, a.amount FROM \`owner_payout_allocations\` a
             JOIN \`owner_payouts\` p ON p.id = a.payoutId
             WHERE a.statementId = ? ORDER BY p.payoutDate DESC, p.id DESC`,
            [statement.id]
        );
        return NextResponse.json({ ...statement, balance: Number(statement.totalAmount) - Number(statement.paidAmount), lines, payouts });
    } catch (error) {
        console.error("Error fetching owner statement:", error);
        return NextResponse.json({ message: "Error fetching owner statement" }, { status: 500 });
    }
}

const patchSchema = z.object({ action: z.enum(["approve", "cancel", "recalculate"]), notes: z.string().max(2000).optional() });

// approve: DRAFT -> APPROVED (freezes the amounts). cancel: DRAFT/APPROVED -> CANCELLED (only while nothing is paid).
// recalculate: re-reads the DTLs / billing and rebuilds the lines of a DRAFT.
export async function PATCH(request, { params }) {
    try {
        const { action } = patchSchema.parse(await request.clone().json());
        const g = await guardPayouts("Owner Payouts", "Edit");
        if (g.error) return g.error;
        const { id } = await params;
        const statementId = Number(id);

        let result;
        await withTenantTransaction(async (tx) => {
            const [rows] = await tx.execute("SELECT * FROM `owner_statements` WHERE id = ? FOR UPDATE", [statementId]);
            const st = rows[0];
            if (!st) throw new AppError("Statement not found", 404);
            if (action === "approve") {
                if (st.status !== "DRAFT") throw new AppError("Only a draft statement can be approved", 409);
                if (!(Number(st.totalAmount) > 0)) throw new AppError("A statement with no amount cannot be approved. Check the payout rates or recalculate.", 400);
                await tx.execute("UPDATE `owner_statements` SET status = 'APPROVED', approvedAt = NOW(3), approvedBy = ? WHERE id = ?", [g.session.userId ?? null, statementId]);
            } else if (action === "cancel") {
                if (st.status === "CANCELLED") throw new AppError("Statement is already cancelled", 409);
                if (Number(st.paidAmount) > 0) throw new AppError("Reverse the payouts allocated to this statement before cancelling it", 409);
                await tx.execute("UPDATE `owner_statements` SET status = 'CANCELLED' WHERE id = ?", [statementId]);
            } else {
                if (st.status !== "DRAFT") throw new AppError("Only a draft statement can be recalculated", 409);
                const built = await buildStatementLines((s, p) => tx.execute(s, p), st.supplierId, st.periodStart, st.periodEnd);
                await tx.execute("DELETE FROM `owner_statement_lines` WHERE statementId = ?", [statementId]);
                await insertStatementLines(tx, statementId, built.lines);
                await tx.execute("UPDATE `owner_statements` SET totalAmount = ? WHERE id = ?", [built.total, statementId]);
            }
            const [after] = await tx.execute("SELECT * FROM `owner_statements` WHERE id = ?", [statementId]);
            result = after[0];
        });
        await logActivity("OWNER_STATEMENT", statementId, action.toUpperCase(), `Owner statement ${result.statementCode}: ${action}`);
        return NextResponse.json(result);
    } catch (error) {
        if (error instanceof z.ZodError) return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        if (error instanceof AppError) return NextResponse.json({ message: error.message }, { status: error.status });
        console.error("Error updating owner statement:", error);
        return NextResponse.json({ message: "Error updating owner statement" }, { status: 500 });
    }
}

export async function DELETE(_request, { params }) {
    try {
        const g = await guardPayouts("Owner Payouts", "Delete");
        if (g.error) return g.error;
        const { id } = await params;
        const [[st]] = await dbTenant("SELECT status, statementCode FROM `owner_statements` WHERE id = ?", [Number(id)]);
        if (!st) return NextResponse.json({ message: "Statement not found" }, { status: 404 });
        if (st.status !== "DRAFT") return NextResponse.json({ message: "Only a draft statement can be deleted. Cancel an approved one instead." }, { status: 409 });
        await dbTenant("DELETE FROM `owner_statements` WHERE id = ? AND status = 'DRAFT'", [Number(id)]);
        await logActivity("OWNER_STATEMENT", Number(id), "DELETE", `Deleted draft owner statement ${st.statementCode}`);
        return NextResponse.json({ message: "Deleted" });
    } catch (error) {
        console.error("Error deleting owner statement:", error);
        return NextResponse.json({ message: "Error deleting owner statement" }, { status: 500 });
    }
}
