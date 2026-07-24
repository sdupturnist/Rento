import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { z } from "zod";

const materialSchema = z.object({
    name: z.string().min(1),
    totalQuantity: z.number().min(0),
    costPerDay: z.number().min(0),
    status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
    remarks: z.string().optional().nullable(),
});

export async function GET(req) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canView = await verifySessionPermission(session, "Materials", "View");
        if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const { searchParams } = new URL(req.url);
        const page = parseInt(searchParams.get("page") || "0");
        const perPage = Math.min(Math.max(parseInt(searchParams.get("perPage") || "25") || 25, 1), 100);
        const search = (searchParams.get("search") || "").trim();

        const whereClauses = [];
        const whereParams = [];
        if (search) {
            whereClauses.push("(m.name LIKE ? OR m.materialCode LIKE ?)");
            const s = `%${search}%`;
            whereParams.push(s, s);
        }
        const whereStr = whereClauses.length ? "WHERE " + whereClauses.join(" AND ") : "";

        const allocatedSubquery = `COALESCE((
            SELECT SUM(ab.quantity) FROM \`assignment_blocks\` ab
            INNER JOIN \`assignments\` a ON a.id = ab.assignmentId
            WHERE ab.materialId = m.id AND ab.blockType = 'MATERIAL'
              AND ab.status != 'STOPPED' AND a.status NOT IN ('COMPLETED') AND ab.endDate >= CURDATE()
        ), 0) as allocatedQty`;

        if (page > 0) {
            const offset = (page - 1) * perPage;
            const [[{ total }]] = await dbTenant(`SELECT COUNT(*) as total FROM \`materials\` m ${whereStr}`, whereParams);
            const [rows] = await dbTenant(
                `SELECT m.*, ${allocatedSubquery} FROM \`materials\` m ${whereStr} ORDER BY m.createdAt DESC, m.id DESC LIMIT ${perPage} OFFSET ${offset}`,
                whereParams
            );
            return NextResponse.json({
                data: rows.map(r => ({ ...r, allocatedQty: Number(r.allocatedQty), availableQty: Math.max(0, Number(r.totalQuantity) - Number(r.allocatedQty)) })),
                total: Number(total), page, perPage,
            });
        }

        const [rows] = await dbTenant(`
            SELECT m.*, ${allocatedSubquery}
            FROM \`materials\` m ${whereStr}
            ORDER BY m.createdAt DESC, m.id DESC
        `, whereParams);

        return NextResponse.json(rows.map(r => ({
            ...r,
            allocatedQty: Number(r.allocatedQty),
            availableQty: Math.max(0, Number(r.totalQuantity) - Number(r.allocatedQty)),
        })));
    } catch (error) {
        console.error("GET materials error:", error);
        return NextResponse.json({ message: "Error fetching materials" }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canAdd = await verifySessionPermission(session, "Materials", "Add");
        if (!canAdd) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const body = await req.json();
        const data = materialSchema.parse(body);

        const materialId = await withTenantTransaction(async (tx) => {
            const { code } = await reserveSequentialCode(tx, {
                tableName: "entity_code_settings",
                createSql: "INSERT INTO `entity_code_settings` (entityType, codePrefix, startingNumber, numberPadding) VALUES (?, ?, ?, ?)",
                createParams: ["MATERIAL", "MAT", 1001, 4],
                whereKey: "entityType",
                whereValue: "MATERIAL",
                prefixField: "codePrefix",
                numberField: "startingNumber",
                paddingField: "numberPadding",
                separator: "-",
                entityTableName: "materials",
                entityCodeField: "materialCode",
            });

            const [result] = await tx.execute(
                `INSERT INTO \`materials\` (materialCode, name, totalQuantity, costPerDay, status, remarks, createdAt, updatedAt)
                 VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())`,
                [code, data.name, data.totalQuantity, data.costPerDay, data.status, data.remarks ?? null]
            );
            return result.insertId;
        });

        await logActivity("MATERIAL", materialId, "CREATE", `Created material: ${data.name}`);
        return NextResponse.json({ id: materialId, success: true }, { status: 201 });
    } catch (error) {
        if (error instanceof z.ZodError)
            return NextResponse.json({ message: "Validation failed", errors: error.errors }, { status: 400 });
        console.error("POST material error:", error);
        return NextResponse.json({ message: "Error creating material" }, { status: 500 });
    }
}
