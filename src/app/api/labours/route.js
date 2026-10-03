import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { getLabourSettingsStrict } from "@/app/lib/labour-mode";
import { labourQuantitySchema, labourPersonSchema, findDuplicateLabourPerson } from "@/app/lib/labour-schema";
import { revalidatePath } from "next/cache";
import * as z from "zod";
import { zodErrorBody } from "@/app/lib/zod-response";
import { escapeLike } from "@/app/lib/sql-like";

export async function GET(req) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canView = (await verifySessionPermission(session, "Labours", "View")) || (await verifySessionPermission(session, "Reports", "View")); // Reports-only roles need this list for report filter dropdowns
        if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const { searchParams } = new URL(req.url);
        const page = parseInt(searchParams.get("page") || "0");
        const perPage = Math.min(Math.max(parseInt(searchParams.get("perPage") || "25") || 25, 1), 100);
        const search = (searchParams.get("search") || "").trim();
        const status = (searchParams.get("status") || "").trim();

        // Default to the active labour mode. `mode=ALL` returns both kinds (used when a form
        // must resolve an existing record that was created in the other mode).
        const requestedMode = (searchParams.get("mode") || "").toUpperCase();
        const mode = ["QUANTITY", "PERSON", "ALL"].includes(requestedMode)
            ? requestedMode
            : (await getLabourSettingsStrict()).labourMode;

        const whereClauses = [];
        const whereParams = [];
        if (mode !== "ALL") {
            whereClauses.push("l.labourMode = ?");
            whereParams.push(mode);
        }
        if (status) {
            whereClauses.push("l.status = ?");
            whereParams.push(status);
        }
        if (search) {
            whereClauses.push("(l.labourType LIKE ? OR l.labourCode LIKE ? OR l.phoneNumber LIKE ? OR n.name LIKE ?)");
            const s = `%${escapeLike(search)}%`;
            whereParams.push(s, s, s, s);
        }
        const whereStr = whereClauses.length ? "WHERE " + whereClauses.join(" AND ") : "";

        const joins = `FROM \`labours\` l LEFT JOIN \`nationalities\` n ON n.id = l.nationalityId`;
        const allocatedSubquery = `COALESCE((
            SELECT SUM(ab.quantity) FROM \`assignment_blocks\` ab
            INNER JOIN \`assignments\` a ON a.id = ab.assignmentId
            WHERE ab.labourTypeId = l.id AND ab.blockType = 'LABOUR'
              AND ab.status != 'STOPPED' AND a.status NOT IN ('COMPLETED') AND ab.endDate >= CURDATE()
        ), 0) as allocatedQty`;
        const selectCols = `l.*, n.name as nationality_name, ${allocatedSubquery}`;

        const shape = (r) => ({
            ...r,
            hourlyRate: r.hourlyRate != null ? Number(r.hourlyRate) : 0,
            allocatedQty: Number(r.allocatedQty),
            availableQty: Math.max(0, Number(r.totalQuantity) - Number(r.allocatedQty)),
            allocated: Number(r.allocatedQty) > 0,
            nationality: r.nationalityId ? { id: r.nationalityId, name: r.nationality_name } : null,
        });

        if (page > 0) {
            const offset = (page - 1) * perPage;
            const [[{ total }]] = await dbTenant(`SELECT COUNT(*) as total ${joins} ${whereStr}`, whereParams);
            const [rows] = await dbTenant(
                `SELECT ${selectCols} ${joins} ${whereStr} ORDER BY l.createdAt DESC, l.id DESC LIMIT ${perPage} OFFSET ${offset}`,
                whereParams
            );
            return NextResponse.json({ data: rows.map(shape), total: Number(total), page, perPage });
        }

        const [rows] = await dbTenant(
            `SELECT ${selectCols} ${joins} ${whereStr} ORDER BY l.createdAt DESC, l.id DESC`,
            whereParams
        );
        const list = rows.map(shape);

        // Person rows carry their documents (parity with GET /api/operators).
        const personIds = list.filter((r) => r.labourMode === "PERSON").map((r) => r.id);
        if (personIds.length > 0) {
            const [docs] = await dbTenant(
                `SELECT ld.*, dt.name as documentTypeName FROM \`labour_documents\` ld
                 LEFT JOIN \`labour_document_types\` dt ON dt.id = ld.documentTypeId
                 WHERE ld.labourId IN (${personIds.map(() => "?").join(",")})`,
                personIds
            );
            const byLabour = {};
            for (const d of docs) (byLabour[d.labourId] ||= []).push(d);
            for (const r of list) if (r.labourMode === "PERSON") r.documents = byLabour[r.id] || [];
        }
        return NextResponse.json(list);
    } catch (error) {
        console.error("GET labours error:", error);
        return NextResponse.json({ message: "Error fetching labours" }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canAdd = await verifySessionPermission(session, "Labours", "Add");
        if (!canAdd) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const body = await req.json();
        // New records are always created in the currently active mode. Strict read: a DB hiccup
        // must fail the request, never silently create the record in the wrong mode.
        const { labourMode } = await getLabourSettingsStrict();
        const codeConfig = {
            tableName: "entity_code_settings",
            createSql: "INSERT INTO `entity_code_settings` (entityType, codePrefix, startingNumber, numberPadding, labourMode) VALUES (?, ?, ?, ?, ?)",
            createParams: ["LABOUR", "LAB", 1001, 4, labourMode],
            whereKey: "entityType",
            whereValue: "LABOUR",
            prefixField: "codePrefix",
            numberField: "startingNumber",
            paddingField: "numberPadding",
            separator: "-",
            entityTableName: "labours",
            entityCodeField: "labourCode",
        };

        if (labourMode === "PERSON") {
            const data = labourPersonSchema.parse(body);
            if (data.email) {
                const [existing] = await dbTenant("SELECT id, labourType FROM `labours` WHERE email = ? LIMIT 1", [data.email]);
                if (existing?.[0])
                    return NextResponse.json({ message: `A labourer with email "${data.email}" already exists (${existing[0].labourType}).` }, { status: 409 });
            }
            if (!["INACTIVE", "DISABLED"].includes(data.status)) {
                const dupe = await findDuplicateLabourPerson(dbTenant, { name: data.name, phoneNumber: data.phoneNumber });
                if (dupe)
                    return NextResponse.json({ message: `A labourer named "${dupe.labourType}" with phone number "${data.phoneNumber}" already exists.` }, { status: 409 });
            }
            const labourId = await withTenantTransaction(async (tx) => {
                const { code } = await reserveSequentialCode(tx, codeConfig);
                const [result] = await tx.execute(
                    `INSERT INTO \`labours\` (labourCode, labourType, labourMode, totalQuantity, costPerDay, status, remarks,
                     nationalityId, phoneNumber, phoneCountryCode, email, address, baseRateType, hourlyRate, createdAt, updatedAt)
                     VALUES (?, ?, 'PERSON', 1, 0, ?, NULL, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
                    [
                        code, data.name, data.status, data.nationalityId || null, data.phoneNumber || null,
                        data.phoneCountryCode || "+971", data.email || null, data.address || null,
                        data.baseRateType, data.hourlyRate,
                    ]
                );
                const newId = result.insertId;
                for (const doc of data.documents || []) {
                    await tx.execute(
                        `INSERT INTO \`labour_documents\` (documentTypeId, name, url, expiryDate, labourId, createdAt)
                         VALUES (?, ?, ?, ?, ?, NOW())`,
                        [doc.documentTypeId, doc.name || "", doc.url, doc.expiryDate ? new Date(doc.expiryDate) : null, newId]
                    );
                }
                return newId;
            });
            await logActivity("LABOUR", labourId, "CREATE", `Created labourer: ${data.name}`);
            revalidatePath("/labours");
            return NextResponse.json({ id: labourId, success: true }, { status: 201 });
        }

        const data = labourQuantitySchema.parse(body);
        const labourId = await withTenantTransaction(async (tx) => {
            const { code } = await reserveSequentialCode(tx, codeConfig);
            const [result] = await tx.execute(
                `INSERT INTO \`labours\` (labourCode, labourType, labourMode, totalQuantity, costPerDay, status, remarks, createdAt, updatedAt)
                 VALUES (?, ?, 'QUANTITY', ?, ?, ?, ?, NOW(), NOW())`,
                [code, data.labourType, data.totalQuantity, data.costPerDay, data.status, data.remarks ?? null]
            );
            return result.insertId;
        });

        await logActivity("LABOUR", labourId, "CREATE", `Created labour type: ${data.labourType}`);
        revalidatePath("/labours");
        return NextResponse.json({ id: labourId, success: true }, { status: 201 });
    } catch (error) {
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Validation failed"), { status: 400 });
        console.error("POST labour error:", error);
        return NextResponse.json({ message: "Error creating labour" }, { status: 500 });
    }
}
