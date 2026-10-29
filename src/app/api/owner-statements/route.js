import { NextResponse } from "next/server";
import { z } from "zod";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { logActivity } from "@/app/lib/logger";
import { AppError } from "@/app/lib/errors";
import {
    guardPayouts, generateOwnerCode, buildStatementLines, insertStatementLines, findOverlappingStatement,
} from "@/app/lib/owner-payouts";
import { zodErrorBody } from "@/app/lib/zod-response";

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Use a YYYY-MM-DD date").transform((s) => s.slice(0, 10));
const createSchema = z.object({
    supplierId: z.coerce.number().int().positive(),
    periodStart: dateStr,
    periodEnd: dateStr,
    notes: z.string().max(2000).optional().nullable(),
    preview: z.boolean().optional(),
}).refine((v) => v.periodEnd >= v.periodStart, { message: "Period end cannot be before period start", path: ["periodEnd"] });

export async function GET(request) {
    try {
        const g = await guardPayouts("Owner Payouts", "View");
        if (g.error) return g.error;
        const { searchParams } = new URL(request.url);
        const where = ["1 = 1"];
        const params = [];
        const supplierId = Number(searchParams.get("supplierId"));
        if (supplierId) { where.push("os.supplierId = ?"); params.push(supplierId); }
        const status = searchParams.get("status");
        if (["DRAFT", "APPROVED", "CANCELLED"].includes(status)) { where.push("os.status = ?"); params.push(status); }
        // Unpaid approved statements only (used by the payout form).
        if (searchParams.get("outstanding") === "1") where.push("os.status = 'APPROVED' AND os.paidAmount < os.totalAmount");
        const [rows] = await dbTenant(
            `SELECT os.*, DATE_FORMAT(os.periodStart, '%Y-%m-%d') AS periodStart, DATE_FORMAT(os.periodEnd, '%Y-%m-%d') AS periodEnd, s.name AS supplierName, s.supplierCode
             FROM \`owner_statements\` os JOIN \`suppliers\` s ON s.id = os.supplierId
             WHERE ${where.join(" AND ")} ORDER BY os.periodEnd DESC, os.id DESC LIMIT 500`,
            params
        );
        return NextResponse.json({ statements: rows.map((r) => ({ ...r, balance: Number(r.totalAmount) - Number(r.paidAmount) })) });
    } catch (error) {
        console.error("Error fetching owner statements:", error);
        return NextResponse.json({ message: "Error fetching owner statements" }, { status: 500 });
    }
}

export async function POST(request) {
    try {
        const g = await guardPayouts("Owner Payouts", "Add");
        if (g.error) return g.error;
        const data = createSchema.parse(await request.json());

        if (data.preview) {
            const built = await buildStatementLines(dbTenant, data.supplierId, data.periodStart, data.periodEnd);
            if (!built) return NextResponse.json({ message: "Owner not found" }, { status: 404 });
            const overlap = await findOverlappingStatement(dbTenant, data.supplierId, data.periodStart, data.periodEnd);
            return NextResponse.json({ lines: built.lines, total: built.total, overlap });
        }

        let created;
        await withTenantTransaction(async (tx) => {
            // Serialise statements of one owner so two overlapping periods cannot both pass the check.
            await tx.execute("SELECT id FROM `suppliers` WHERE id = ? FOR UPDATE", [data.supplierId]);
            const overlap = await findOverlappingStatement((s, p) => tx.execute(s, p), data.supplierId, data.periodStart, data.periodEnd);
            if (overlap) throw new AppError(`This period overlaps statement ${overlap.statementCode}. Cancel it first or choose another period.`, 409);
            const built = await buildStatementLines((s, p) => tx.execute(s, p), data.supplierId, data.periodStart, data.periodEnd);
            if (!built) throw new AppError("Owner not found", 404);
            if (!built.lines.length) throw new AppError("This owner has no third-party vehicles linked. Link vehicles to the owner first.", 400);
            const statementCode = await generateOwnerCode(tx, "OWNER_STATEMENT");
            const [res] = await tx.execute(
                `INSERT INTO \`owner_statements\` (statementCode, supplierId, periodStart, periodEnd, status, totalAmount, notes, createdBy, createdAt, updatedAt)
                 VALUES (?, ?, ?, ?, 'DRAFT', ?, ?, ?, NOW(3), NOW(3))`,
                [statementCode, data.supplierId, data.periodStart, data.periodEnd, built.total, data.notes || null, g.session.userId ?? null]
            );
            await insertStatementLines(tx, res.insertId, built.lines);
            const [rows] = await tx.execute("SELECT * FROM `owner_statements` WHERE id = ?", [res.insertId]);
            created = rows[0];
        });
        await logActivity("OWNER_STATEMENT", created.id, "CREATE", `Created owner statement ${created.statementCode} (${data.periodStart} to ${data.periodEnd})`);
        return NextResponse.json(created, { status: 201 });
    } catch (error) {
        if (error instanceof z.ZodError) return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        if (error instanceof AppError) return NextResponse.json({ message: error.message }, { status: error.status });
        console.error("Error creating owner statement:", error);
        return NextResponse.json({ message: "Error creating owner statement" }, { status: 500 });
    }
}
