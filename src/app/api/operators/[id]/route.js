import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { hasActiveOperatorBlock, isTakingOutOfService, OPERATOR_IN_USE_MESSAGE } from "@/app/lib/resource-status-guard";
import * as z from "zod";
import { checkEntityUsage, buildUsageError, deleteIfUnused, usageConflictResponse } from "@/app/lib/entity-usage";
import { revalidatePath } from "next/cache";
import { deleteFilesByUrl } from "@/app/lib/storage";
import { isSafeUploadUrl } from "@/app/lib/file-storage";
import { zodErrorBody } from "@/app/lib/zod-response";
import { LEN, maxText, requiredText, moneyNumber } from "@/app/lib/field-limits";
import { findDuplicateByKey, normalizeDupKey } from "@/app/lib/duplicate-guards";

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
    baseRateType: z.literal("HOURLY"),
    hourlyRate: moneyNumber("Hourly rate"),
    documents: z.array(z.object({
        id: z.number().optional(),
        documentTypeId: z.number(),
        name: z.string().optional().nullable(),
        // Must be a same-origin /api/uploads/... path from our own upload endpoint — an
        // unrestricted string here is a stored-XSS vector once rendered in a plain <a href>.
        url: z.string().refine(isSafeUploadUrl, "Invalid document URL"),
        expiryDate: z.string().optional().nullable(),
    })).optional(),
});

export async function GET(request, props) {
    const params = await props.params;
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await verifySessionPermission(session, "Operators", "View");
    if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt(params.id);
    if (isNaN(id)) return NextResponse.json({ message: "Invalid ID" }, { status: 400 });

    try {
        const [rows] = await dbTenant(`
            SELECT o.*, n.name as nationality_name, l.name as licenseType_name
            FROM \`operators\` o
            LEFT JOIN \`nationalities\` n ON n.id = o.nationalityId
            LEFT JOIN \`license_types\` l ON l.id = o.licenseTypeId
            WHERE o.id = ? LIMIT 1
        `, [id]);

        if (!rows || rows.length === 0)
            return NextResponse.json({ message: "Operator not found" }, { status: 404 });

        const operator = rows[0];
        const [docs] = await dbTenant(`SELECT * FROM \`operator_documents\` WHERE operatorId = ?`, [id]);
        operator.documents = docs || [];
        operator.nationality = operator.nationalityId ? { id: operator.nationalityId, name: operator.nationality_name } : null;
        operator.licenseType = operator.licenseTypeId ? { id: operator.licenseTypeId, name: operator.licenseType_name } : null;

        return NextResponse.json(operator);
    } catch (error) {
        console.error("Error fetching operator:", error);
        return NextResponse.json({ message: "Error fetching operator" }, { status: 500 });
    }
}

export async function PUT(request, props) {
    const params = await props.params;
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canEdit = await verifySessionPermission(session, "Operators", "Edit");
    if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt(params.id);
    if (isNaN(id)) return NextResponse.json({ message: "Invalid ID" }, { status: 400 });

    try {
        const body = await request.json();
        const data = operatorSchema.parse(body);

        // The full edit form can change status too — apply the same "no off-duty while booked" rule
        // as the status route (only when the status actually changes; reactivation always allowed).
        const [statusRows] = await dbTenant(`SELECT status FROM \`operators\` WHERE id = ? LIMIT 1`, [id]);
        if (statusRows?.[0] && isTakingOutOfService(statusRows[0].status, data.status) && await hasActiveOperatorBlock(id)) {
            return NextResponse.json({ message: OPERATOR_IN_USE_MESSAGE }, { status: 409 });
        }

        // Duplicate licence/email check on edit (create already had one). Only when the value
        // actually changed, so an operator that already shares one with a legacy row stays editable.
        const [[curOp] = []] = await dbTenant(`SELECT licenseNumber, email FROM \`operators\` WHERE id = ? LIMIT 1`, [id]);
        if (data.licenseNumber && normalizeDupKey(data.licenseNumber) !== normalizeDupKey(curOp?.licenseNumber)) {
            const [licRows] = await dbTenant(`SELECT id, name, licenseNumber FROM \`operators\` WHERE licenseNumber IS NOT NULL AND licenseNumber != '' AND id != ?`, [id]);
            const dup = findDuplicateByKey(licRows, "licenseNumber", data.licenseNumber);
            if (dup)
                return NextResponse.json({ message: `An operator with license number "${data.licenseNumber}" already exists (${dup.name}).` }, { status: 409 });
        }
        if (data.email && data.email !== curOp?.email) {
            const [[dupEmail] = []] = await dbTenant(`SELECT name FROM \`operators\` WHERE email = ? AND id != ? LIMIT 1`, [data.email, id]);
            if (dupEmail)
                return NextResponse.json({ message: `An operator with email "${data.email}" already exists (${dupEmail.name}).` }, { status: 409 });
        }

        const [oldDocRows] = await dbTenant(`SELECT url FROM \`operator_documents\` WHERE operatorId = ?`, [id]);
        const oldDocUrls = (oldDocRows || []).map((d) => d.url).filter(Boolean);

        await withTenantTransaction(async (tx) => {
            // Update operator
            await tx.execute(`
                UPDATE \`operators\` SET
                name = ?, nationalityId = ?, phoneNumber = ?, phoneCountryCode = ?, email = ?, address = ?,
                experienceYears = ?, licenseTypeId = ?, licenseNumber = ?,
                licenseIssueDate = ?, licenseExpiry = ?, status = ?,
                baseRateType = ?, hourlyRate = ?, updatedAt = NOW()
                WHERE id = ?
            `, [
                data.name, data.nationalityId || null, data.phoneNumber || null, data.phoneCountryCode || '+971', data.email || null, data.address || null,
                data.experienceYears || null, data.licenseTypeId, data.licenseNumber || null,
                data.licenseIssueDate ? new Date(data.licenseIssueDate) : null,
                data.licenseExpiry ? new Date(data.licenseExpiry) : null,
                data.status, data.baseRateType, data.hourlyRate, id
            ]);

            // Sync documents: Delete and recreate for simplicity
            await tx.execute(`DELETE FROM \`operator_documents\` WHERE operatorId = ?`, [id]);
            if (data.documents && data.documents.length > 0) {
                for (const doc of data.documents) {
                    await tx.execute(`
                        INSERT INTO \`operator_documents\` (operatorId, documentTypeId, name, url, expiryDate, createdAt)
                        VALUES (?, ?, ?, ?, ?, NOW())
                    `, [id, doc.documentTypeId, doc.name ?? "", doc.url, doc.expiryDate ? new Date(doc.expiryDate) : null]);
                }
            }
        });

        const newDocUrls = new Set((data.documents || []).map((d) => d.url).filter(Boolean));
        const removedDocUrls = oldDocUrls.filter((u) => !newDocUrls.has(u));
        if (removedDocUrls.length > 0) {
            await deleteFilesByUrl(removedDocUrls);
        }

        // Refetch for response
        const [rows] = await dbTenant(`SELECT * FROM \`operators\` WHERE id = ? LIMIT 1`, [id]);
        const operator = rows[0];
        const [docs] = await dbTenant(`SELECT * FROM \`operator_documents\` WHERE operatorId = ?`, [id]);
        operator.documents = docs || [];

        await logActivity("OPERATOR", id, "UPDATE", `Updated operator: ${operator.name} (Status: ${operator.status})`);
        revalidatePath("/operators");
        revalidatePath(`/operators/${id}`);
        return NextResponse.json(operator);
    } catch (error) {
        if (error?.code === "ER_DUP_ENTRY" || error?.errno === 1062) {
            // Database-level unique index (db_scripts/check-duplicate-integrity.js --apply-unique) caught a racing duplicate.
            return NextResponse.json({ message: "An operator with this license number already exists." }, { status: 409 });
        }
        console.error("Error updating operator:", error);
        if (error instanceof z.ZodError) return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        return NextResponse.json({ message: "Error updating operator" }, { status: 500 });
    }
}

export async function DELETE(request, props) {
    const params = await props.params;
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canDelete = await verifySessionPermission(session, "Operators", "Delete");
    if (!canDelete) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt(params.id);
    if (isNaN(id)) return NextResponse.json({ message: "Invalid ID" }, { status: 400 });

    try {
        const { inUse, usedIn, counts } = await checkEntityUsage("operator", id);
        if (inUse)
            return NextResponse.json({ message: buildUsageError(usedIn, counts) }, { status: 409 });

        const [opRows] = await dbTenant(`SELECT name FROM \`operators\` WHERE id = ? LIMIT 1`, [id]);
        const opName = opRows?.[0]?.name ?? `ID:${id}`;

        const [docRows] = await dbTenant(`SELECT url FROM \`operator_documents\` WHERE operatorId = ?`, [id]);
        const docUrls = (docRows || []).map((d) => d.url).filter(Boolean);

        await deleteIfUnused({ entityType: "operator", table: "operators", id }, async (tx) => {
            await tx.execute(`DELETE FROM \`operator_documents\` WHERE operatorId = ?`, [id]);
            await tx.execute(`DELETE FROM \`operators\` WHERE id = ?`, [id]);
        });

        if (docUrls.length > 0) {
            await deleteFilesByUrl(docUrls);
        }

        await logActivity("OPERATOR", id, "DELETE", `Deleted operator: ${opName}`);
        revalidatePath("/operators");
        revalidatePath(`/operators/${id}`);
        return NextResponse.json({ message: "Operator deleted successfully" });
    } catch (error) {
        console.error("Error deleting operator:", error);
        const conflict = usageConflictResponse(error);
        if (conflict) return conflict;
        return NextResponse.json({ message: "Error deleting operator" }, { status: 500 });
    }
}
