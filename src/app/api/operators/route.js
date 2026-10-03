import { NextResponse } from "next/server";
import { dbTenant, getTenantPool, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import * as z from "zod";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { getSubdomain } from "@/app/lib/db";
import { revalidatePath } from "next/cache";
import { isSafeUploadUrl } from "@/app/lib/file-storage";
import { zodErrorBody } from "@/app/lib/zod-response";
import { LEN, maxText, requiredText, moneyNumber } from "@/app/lib/field-limits";
import { findDuplicateByKey } from "@/app/lib/duplicate-guards";
import { escapeLike } from "@/app/lib/sql-like";

const operatorSchema = z.object({
    name: requiredText(LEN.varchar, "Name"),
    nationalityId: z.number().optional().nullable(),
    phoneNumber: maxText(LEN.varchar, "Phone number").optional().nullable(),
    phoneCountryCode: maxText(LEN.countryCode, "Phone country code").optional().nullable(),
    email: z.string().email().refine((s) => [...s].length <= LEN.varchar, "Email must be at most 191 characters").optional().nullable().or(z.literal("")),
    address: maxText(LEN.varchar, "Address").optional().nullable(),
    experienceYears: z.number().min(0, "Experience cannot be negative").max(100, "Experience must be at most 100 years").optional().nullable(),
    licenseTypeId: z.number(),
    licenseNumber: maxText(LEN.varchar, "License number").optional().nullable(),
    licenseIssueDate: z.string().optional().nullable(),
    licenseExpiry: z.string().optional().nullable(),
    status: z.enum(["ACTIVE", "INACTIVE", "DISABLED", "BLOCKED", "ON_LEAVE"]),
    baseRateType: z.literal("HOURLY").default("HOURLY"),
    hourlyRate: moneyNumber("Hourly rate"),
    documents: z.array(z.object({
        documentTypeId: z.number(),
        name: z.string().optional().nullable(),
        // Must be a same-origin /api/uploads/... path from our own upload endpoint — an
        // unrestricted string here is a stored-XSS vector once rendered in a plain <a href>.
        url: z.string().refine(isSafeUploadUrl, "Invalid document URL"),
        expiryDate: z.string().optional().nullable(),
    })).optional(),
});

export async function GET(request) {
    try {
        const session = await getSession();
        if (!session)
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canView = (await verifySessionPermission(session, "Operators", "View")) || (await verifySessionPermission(session, "Reports", "View")); // Reports-only roles need this list for report filter dropdowns
        if (!canView)
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const { searchParams } = new URL(request.url);
        const page = parseInt(searchParams.get("page") || "0");
        const perPage = Math.min(Math.max(parseInt(searchParams.get("perPage") || "25") || 25, 1), 100);
        const search = (searchParams.get("search") || "").trim();

        const joins = `FROM \`operators\` o
            LEFT JOIN \`nationalities\` n ON n.id = o.nationalityId
            LEFT JOIN \`license_types\` lt ON lt.id = o.licenseTypeId`;
        const selectCols = `o.*, n.name as nationality_name, lt.name as licenseType_name`;

        const whereClauses = [];
        const whereParams = [];
        if (search) {
            whereClauses.push("(o.name LIKE ? OR o.operatorCode LIKE ? OR o.licenseNumber LIKE ? OR n.name LIKE ?)");
            const s = `%${escapeLike(search)}%`;
            whereParams.push(s, s, s, s);
        }
        const whereStr = whereClauses.length ? "WHERE " + whereClauses.join(" AND ") : "";

        if (page > 0) {
            const offset = (page - 1) * perPage;
            const [[{ total }]] = await dbTenant(`SELECT COUNT(*) as total ${joins} ${whereStr}`, whereParams);
            const [rows] = await dbTenant(
                `SELECT ${selectCols} ${joins} ${whereStr} ORDER BY o.createdAt DESC, o.id DESC LIMIT ${perPage} OFFSET ${offset}`,
                whereParams
            );
            const data = (rows || []).map(op => ({
                ...op,
                nationality: op.nationalityId ? { id: op.nationalityId, name: op.nationality_name } : null,
                licenseType: { id: op.licenseTypeId, name: op.licenseType_name },
                documents: [],
            }));
            return NextResponse.json({ data, total: Number(total), page, perPage });
        }

        const [operators] = await dbTenant(
            `SELECT ${selectCols} ${joins} ORDER BY o.createdAt DESC, o.id DESC`,
            []
        );

        const operatorIds = (operators || []).map((op) => op.id);
        const docsByOperator = {};
        if (operatorIds.length > 0) {
            const placeholders = operatorIds.map(() => "?").join(",");
            const [allDocs] = await dbTenant(
                `SELECT od.*, dt.name as documentTypeName
                 FROM \`operator_documents\` od
                 LEFT JOIN \`operator_document_types\` dt ON dt.id = od.documentTypeId
                 WHERE od.operatorId IN (${placeholders})`,
                operatorIds
            );
            for (const doc of allDocs) {
                if (!docsByOperator[doc.operatorId]) docsByOperator[doc.operatorId] = [];
                docsByOperator[doc.operatorId].push(doc);
            }
        }

        const enriched = (operators || []).map((op) => ({
            ...op,
            nationality: op.nationalityId ? { id: op.nationalityId, name: op.nationality_name } : null,
            licenseType: { id: op.licenseTypeId, name: op.licenseType_name },
            documents: docsByOperator[op.id] || [],
        }));

        return NextResponse.json(enriched);
    } catch (error) {
        console.error("Error fetching operators:", error);
        return NextResponse.json({ message: "Error fetching operators" }, { status: 500 });
    }
}

export async function POST(request) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    // Creating needs "Add" (what the New page gates on) or "Edit" (the original requirement, kept).
    const canEdit = ((await verifySessionPermission(session, "Operators", "Add")) || (await verifySessionPermission(session, "Operators", "Edit")));
    if (!canEdit)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });


    try {
        const body = await request.json();
        const data = operatorSchema.parse(body);

        if (data.licenseNumber) {
            // Normalised comparison (case, spaces, Arabic digits); stored value untouched.
            const [licRows] = await dbTenant(`SELECT id, name, licenseNumber FROM \`operators\` WHERE licenseNumber IS NOT NULL AND licenseNumber != ''`);
            const dup = findDuplicateByKey(licRows, "licenseNumber", data.licenseNumber);
            if (dup)
                return NextResponse.json({ message: `An operator with license number "${data.licenseNumber}" already exists (${dup.name}).` }, { status: 409 });
        }
        if (data.email) {
            const [existing] = await dbTenant(`SELECT id, name FROM \`operators\` WHERE email = ? LIMIT 1`, [data.email]);
            if (existing?.[0])
                return NextResponse.json({ message: `An operator with email "${data.email}" already exists (${existing[0].name}).` }, { status: 409 });
        }

        const operatorId = await withTenantTransaction(async (tx) => {
            const { code } = await reserveSequentialCode(tx, {
                tableName: "operator_code_rules",
                createSql: "INSERT INTO `operator_code_rules` (prefix, startingNumber, padding, updatedAt) VALUES (?, ?, ?, NOW())",
                createParams: ["OPR", 1, 4],
                separator: "-",
                entityTableName: "operators",
                entityCodeField: "operatorCode",
            });

            const [result] = await tx.execute(
                `INSERT INTO \`operators\` (operatorCode, name, nationalityId, phoneNumber, phoneCountryCode, email, address,
                 experienceYears, licenseTypeId, licenseNumber, licenseIssueDate, licenseExpiry,
                 status, baseRateType, hourlyRate, createdAt, updatedAt)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
                [
                    code, data.name, data.nationalityId || null, data.phoneNumber || null,
                    data.phoneCountryCode || '+971', data.email || null, data.address || null, data.experienceYears || null,
                    data.licenseTypeId, data.licenseNumber || null,
                    data.licenseIssueDate ? new Date(data.licenseIssueDate) : null,
                    data.licenseExpiry ? new Date(data.licenseExpiry) : null,
                    data.status, data.baseRateType, data.hourlyRate,
                ]
            );
            const newId = result.insertId;

            if (data.documents?.length > 0) {
                for (const doc of data.documents) {
                    await tx.execute(
                        `INSERT INTO \`operator_documents\` (documentTypeId, name, url, expiryDate, operatorId, createdAt)
                         VALUES (?, ?, ?, ?, ?, NOW())`,
                        [doc.documentTypeId, doc.name || "", doc.url, doc.expiryDate ? new Date(doc.expiryDate) : null, newId]
                    );
                }
            }
            return newId;
        });

        await logActivity("OPERATOR", operatorId, "CREATE", `Created operator ID: ${operatorId}`);
        const [rows] = await dbTenant(`SELECT * FROM \`operators\` WHERE id = ? LIMIT 1`, [operatorId]);
        revalidatePath("/operators");
        return NextResponse.json(rows?.[0] || { id: operatorId });
    } catch (error) {
        if (error?.code === "ER_DUP_ENTRY" || error?.errno === 1062) {
            // Database-level unique index (db_scripts/check-duplicate-integrity.js --apply-unique) caught a racing duplicate.
            return NextResponse.json({ message: "An operator with this license number (or code) already exists." }, { status: 409 });
        }
        console.error("Error creating operator:", error);
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        return NextResponse.json({ message: "Error creating operator" }, { status: 500 });
    }
}
