import { NextResponse } from "next/server";
import { normalizeProjectOtStart } from "@/app/lib/hour-split";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { z } from "zod";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { revalidatePath } from "next/cache";
import { ensureProjectColumns } from "@/app/lib/project-schema";
import { zodErrorBody } from "@/app/lib/zod-response";
import { LEN, maxText, requiredText } from "@/app/lib/field-limits";
import { escapeLike } from "@/app/lib/sql-like";
import { attachmentUrlError } from "@/app/lib/upload-url";

const createProjectSchema = z.object({
    name: requiredText(LEN.varchar, "Project name"),
    description: maxText(LEN.longText, "Description").optional().nullable().or(z.literal("")),
    location: maxText(LEN.varchar, "Location").optional(),
    billingCycle: z.enum(["HOURLY", "DAILY"]),
    customerId: z.coerce.number(),
    lpoNumber: maxText(LEN.lpoNumber, "LPO number").optional().nullable(),
    lpoAttachmentPath: maxText(LEN.lpoAttachmentPath, "LPO attachment path").optional().nullable(),
    lpoAttachmentName: maxText(LEN.lpoAttachmentName, "LPO attachment name").optional().nullable(),
    fullDayHours: z.coerce.number().min(0).max(24).optional().nullable(),
    overtimeStartsAfter: z.coerce.number().min(0).max(24).optional().nullable(),
});

export async function GET(request) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = (await verifySessionPermission(session, "Projects", "View")) || (await verifySessionPermission(session, "Reports", "View")); // Reports-only roles need this list for report filter dropdowns
    if (!canView)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    await ensureProjectColumns(request);

    const { searchParams } = new URL(request.url);
    const customerId = searchParams.get("customerId");
    const hasActiveAssignments = searchParams.get("hasActiveAssignments") === "true";
    const page = parseInt(searchParams.get("page") || "0");
    const perPage = Math.min(Math.max(parseInt(searchParams.get("perPage") || "25") || 25, 1), 100);
    const search = (searchParams.get("search") || "").trim();

    let sql = `
        SELECT p.*, c.companyName as customer_companyName
        FROM \`projects\` p
        LEFT JOIN \`customers\` c ON c.id = p.customerId
    `;
    const params = [];
    const conditions = [];

    if (customerId) {
        conditions.push("p.customerId = ?");
        params.push(parseInt(customerId));
    }
    if (hasActiveAssignments) {
        conditions.push(`EXISTS (
            SELECT 1 FROM \`assignments\` a WHERE a.projectId = p.id AND a.status IN ('ACTIVE', 'COMPLETED')
        )`);
    }
    if (search) {
        conditions.push("(p.name LIKE ? OR p.projectCode LIKE ? OR c.companyName LIKE ?)");
        const s = `%${escapeLike(search)}%`;
        params.push(s, s, s);
    }
    if (conditions.length > 0) sql += " WHERE " + conditions.join(" AND ");
    sql += " ORDER BY p.name ASC, p.id ASC";

    let total = null;
    if (page > 0) {
        const [[countRow]] = await dbTenant(`SELECT COUNT(*) as total FROM (${sql}) as counted`, params);
        total = Number(countRow.total);
        const offset = (page - 1) * perPage;
        sql += ` LIMIT ${perPage} OFFSET ${offset}`;
    }

    const [projects] = await dbTenant(sql, params);

    const result = (projects || []).map((p) => ({
        ...p,
        customer: { companyName: p.customer_companyName },
    }));

    if (page > 0) {
        return NextResponse.json({ data: result, total, page, perPage });
    }
    return NextResponse.json(result);
}

export async function POST(request) {
    await ensureProjectColumns(request);
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    // Creating needs "Add" (what the New page gates on) or "Edit" (the original requirement, kept).
    const canEdit = ((await verifySessionPermission(session, "Projects", "Add")) || (await verifySessionPermission(session, "Projects", "Edit")));
    if (!canEdit)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });


    try {
        const body = await request.json();
        const data = createProjectSchema.parse(body);
        const lpoUrlError = attachmentUrlError(data.lpoAttachmentPath, null, "LPO attachment");
        if (lpoUrlError) return NextResponse.json({ message: lpoUrlError }, { status: 400 });

        const [existing] = await dbTenant(
            `SELECT id FROM \`projects\` WHERE customerId = ? AND name = ? LIMIT 1`,
            [data.customerId, data.name]
        );
        if (existing?.[0])
            return NextResponse.json({ message: "Project name already exists for this client." }, { status: 400 });

        const projectId = await withTenantTransaction(async (tx) => {
            const { code } = await reserveSequentialCode(tx, {
                tableName: "project_code_rules",
                createSql: "INSERT INTO `project_code_rules` (prefix, startingNumber, padding, defaultBilling, updatedAt) VALUES (?, ?, ?, ?, NOW())",
                createParams: ["PRJ", 1001, 4, "DAILY"],
                separator: "-",
                entityTableName: "projects",
                entityCodeField: "projectCode",
            });

            const [result] = await tx.execute(
                `INSERT INTO \`projects\` (projectCode, name, description, location, billingCycle, customerId, status, lpoNumber, lpoAttachmentPath, lpoAttachmentName, fullDayHours, overtimeStartsAfter, createdAt, updatedAt)
                 VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, NOW(), NOW())`,
                [code, data.name, data.description || null, data.location || null, data.billingCycle, data.customerId,
                 data.lpoNumber || null, data.lpoAttachmentPath || null, data.lpoAttachmentName || null,
                 data.fullDayHours !== undefined ? data.fullDayHours : null,
                 normalizeProjectOtStart(data.overtimeStartsAfter)]
            );
            return result.insertId;
        });

        await logActivity("PROJECT", projectId, "CREATE", `Project created ID: ${projectId}`);
        const [rows] = await dbTenant(
            `SELECT p.*, c.companyName as customer_companyName
             FROM \`projects\` p LEFT JOIN \`customers\` c ON c.id = p.customerId
             WHERE p.id = ? LIMIT 1`,
            [projectId]
        );
        const p = rows?.[0];
        revalidatePath("/projects");
        return NextResponse.json({ ...p, customer: { companyName: p?.customer_companyName } });
    } catch (error) {
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        return NextResponse.json({ message: "Error creating project" }, { status: 500 });
    }
}
