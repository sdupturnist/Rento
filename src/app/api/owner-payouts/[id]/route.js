import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { guardPayouts } from "@/app/lib/owner-payouts";

export async function GET(_request, { params }) {
    try {
        const g = await guardPayouts("Owner Payouts", "View");
        if (g.error) return g.error;
        const { id } = await params;
        const [[payout]] = await dbTenant(
            `SELECT p.*, DATE_FORMAT(p.payoutDate, '%Y-%m-%d') AS payoutDate, s.name AS supplierName, s.supplierCode FROM \`owner_payouts\` p
             JOIN \`suppliers\` s ON s.id = p.supplierId WHERE p.id = ?`,
            [Number(id)]
        );
        if (!payout) return NextResponse.json({ message: "Payout not found" }, { status: 404 });
        const [allocations] = await dbTenant(
            `SELECT a.statementId, a.amount, os.statementCode FROM \`owner_payout_allocations\` a
             JOIN \`owner_statements\` os ON os.id = a.statementId WHERE a.payoutId = ?`,
            [payout.id]
        );
        return NextResponse.json({ ...payout, allocations });
    } catch (error) {
        console.error("Error fetching owner payout:", error);
        return NextResponse.json({ message: "Error fetching owner payout" }, { status: 500 });
    }
}
