import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { checkEntityUsage, buildUsageError, deleteIfUnused, usageConflictResponse } from "@/app/lib/entity-usage";
import { labourQuantitySchema, labourPersonSchema, findDuplicateLabourPerson } from "@/app/lib/labour-schema";
import { deleteFilesByUrl } from "@/app/lib/storage";
import { revalidatePath } from "next/cache";
import * as z from "zod";
import { zodErrorBody } from "@/app/lib/zod-response";

export async function GET(request, props) {
    const params = await props.params;
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await verifySessionPermission(session, "Labours", "View");
    if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt(params.id);
    if (isNaN(id)) return NextResponse.json({ message: "Invalid ID" }, { status: 400 });
    const [rows] = await dbTenant(
        `SELECT l.*, n.name as nationality_name FROM \`labours\` l
         LEFT JOIN \`nationalities\` n ON n.id = l.nationalityId WHERE l.id = ? LIMIT 1`, [id]);
    if (!rows || rows.length === 0)
        return NextResponse.json({ message: "Labour not found" }, { status: 404 });

    const labour = rows[0];
    labour.nationality = labour.nationalityId ? { id: labour.nationalityId, name: labour.nationality_name } : null;
    if (labour.labourMode === "PERSON") {
        const [docs] = await dbTenant("SELECT * FROM `labour_documents` WHERE labourId = ?", [id]);
        labour.documents = docs || [];
    }
    return NextResponse.json(labour);
}

export async function PUT(request, props) {
    const params = await props.params;
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Labours", "Edit");
        if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const id = parseInt(params.id);
        if (isNaN(id)) return NextResponse.json({ message: "Invalid ID" }, { status: 400 });
        const body = await request.json();

        const [existingRows] = await dbTenant("SELECT labourMode FROM `labours` WHERE id = ? LIMIT 1", [id]);
        if (!existingRows?.length) return NextResponse.json({ message: "Labour not found" }, { status: 404 });
        // The record's own stored mode decides the schema — never the live global setting.
        const rowMode = existingRows[0].labourMode;

        if (rowMode === "PERSON") {
            const data = labourPersonSchema.parse(body);
            if (data.email) {
                const [dupe] = await dbTenant("SELECT id, labourType FROM `labours` WHERE email = ? AND id != ? LIMIT 1", [data.email, id]);
                if (dupe?.[0])
                    return NextResponse.json({ message: `A labourer with email "${data.email}" already exists (${dupe[0].labourType}).` }, { status: 409 });
            }
            if (!["INACTIVE", "DISABLED"].includes(data.status)) {
                const dupe = await findDuplicateLabourPerson(dbTenant, { name: data.name, phoneNumber: data.phoneNumber, excludeId: id });
                if (dupe)
                    return NextResponse.json({ message: `A labourer named "${dupe.labourType}" with phone number "${data.phoneNumber}" already exists.` }, { status: 409 });
            }
            const [oldDocRows] = await dbTenant("SELECT id, documentTypeId, name, url, expiryDate FROM `labour_documents` WHERE labourId = ?", [id]);
            const oldDocUrls = (oldDocRows || []).map((d) => d.url).filter(Boolean);

            await withTenantTransaction(async (tx) => {
                await tx.execute(
                    `UPDATE \`labours\` SET labourType = ?, nationalityId = ?, phoneNumber = ?, phoneCountryCode = ?, email = ?,
                     address = ?, status = ?, baseRateType = ?, hourlyRate = ?, updatedAt = NOW() WHERE id = ?`,
                    [
                        data.name, data.nationalityId || null, data.phoneNumber || null, data.phoneCountryCode || "+971",
                        data.email || null, data.address || null, data.status, data.baseRateType, data.hourlyRate, id,
                    ]
                );
                // Merge instead of delete-all + re-insert: a document whose file (url) is unchanged
                // keeps its row (id / createdAt), changed metadata is updated in place, new ones
                // are inserted and only documents missing from the payload are deleted.
                const existingByUrl = new Map((oldDocRows || []).map((d) => [d.url, d]));
                const keptIds = new Set();
                for (const doc of data.documents || []) {
                    const expiry = doc.expiryDate ? new Date(doc.expiryDate) : null;
                    const existing = existingByUrl.get(doc.url);
                    if (existing && !keptIds.has(existing.id)) {
                        keptIds.add(existing.id);
                        await tx.execute(
                            "UPDATE `labour_documents` SET documentTypeId = ?, name = ?, expiryDate = ? WHERE id = ? AND labourId = ?",
                            [doc.documentTypeId, doc.name ?? "", expiry, existing.id, id]
                        );
                    } else {
                        await tx.execute(
                            `INSERT INTO \`labour_documents\` (labourId, documentTypeId, name, url, expiryDate, createdAt)
                             VALUES (?, ?, ?, ?, ?, NOW())`,
                            [id, doc.documentTypeId, doc.name ?? "", doc.url, expiry]
                        );
                    }
                }
                for (const old of oldDocRows || []) {
                    if (!keptIds.has(old.id)) await tx.execute("DELETE FROM `labour_documents` WHERE id = ? AND labourId = ?", [old.id, id]);
                }
            });

            const newUrls = new Set((data.documents || []).map((d) => d.url).filter(Boolean));
            const removed = oldDocUrls.filter((u) => !newUrls.has(u));
            if (removed.length > 0) await deleteFilesByUrl(removed);

            await logActivity("LABOUR", id, "UPDATE", `Updated labourer: ${data.name} (Status: ${data.status})`);
            revalidatePath("/labours");
            revalidatePath(`/labours/${id}`);
            const [rows] = await dbTenant("SELECT * FROM `labours` WHERE id = ? LIMIT 1", [id]);
            const [docs] = await dbTenant("SELECT * FROM `labour_documents` WHERE labourId = ?", [id]);
            return NextResponse.json({ ...rows[0], documents: docs || [] });
        }

        const data = labourQuantitySchema.parse(body);
        await dbTenant(
            `UPDATE \`labours\` SET labourType = ?, totalQuantity = ?, costPerDay = ?, status = ?, remarks = ?, updatedAt = NOW()
             WHERE id = ?`,
            [data.labourType, data.totalQuantity, data.costPerDay, data.status, data.remarks ?? null, id]
        );

        await logActivity("LABOUR", id, "UPDATE", `Updated labour type: ${data.labourType}`);
        revalidatePath("/labours");
        revalidatePath(`/labours/${id}`);
        const [rows] = await dbTenant("SELECT * FROM `labours` WHERE id = ? LIMIT 1", [id]);
        return NextResponse.json(rows[0]);
    } catch (error) {
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Validation failed"), { status: 400 });
        console.error("PUT labour error:", error);
        return NextResponse.json({ message: "Error updating labour" }, { status: 500 });
    }
}

export async function DELETE(request, props) {
    const params = await props.params;
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canDelete = await verifySessionPermission(session, "Labours", "Delete");
        if (!canDelete) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const id = parseInt(params.id);
        if (isNaN(id)) return NextResponse.json({ message: "Invalid ID" }, { status: 400 });

        const [rows] = await dbTenant("SELECT labourType, labourCode, labourMode FROM `labours` WHERE id = ? LIMIT 1", [id]);
        if (!rows || rows.length === 0)
            return NextResponse.json({ message: "Labour not found" }, { status: 404 });
        const labour = rows[0];

        const { inUse, usedIn, counts } = await checkEntityUsage("labour", id);
        if (inUse)
            return NextResponse.json({ message: buildUsageError(usedIn, counts) }, { status: 409 });

        let docUrls = [];
        if (labour.labourMode === "PERSON") {
            const [docRows] = await dbTenant("SELECT url FROM `labour_documents` WHERE labourId = ?", [id]);
            docUrls = (docRows || []).map((d) => d.url).filter(Boolean);
        }

        await deleteIfUnused({ entityType: "labour", table: "labours", id }, async (tx) => {
            await tx.execute("DELETE FROM `labour_documents` WHERE labourId = ?", [id]);
            await tx.execute("DELETE FROM `labours` WHERE id = ?", [id]);
        });
        if (docUrls.length > 0) await deleteFilesByUrl(docUrls);

        await logActivity("LABOUR", id, "DELETE", `Deleted labour: ${labour.labourType} (${labour.labourCode})`);
        revalidatePath("/labours");
        return NextResponse.json({ message: "Labour deleted successfully." });
    } catch (error) {
        console.error("DELETE labour error:", error);
        const conflict = usageConflictResponse(error);
        if (conflict) return conflict;
        return NextResponse.json({ message: "Error deleting labour" }, { status: 500 });
    }
}
