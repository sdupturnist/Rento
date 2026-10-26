import { NextResponse } from "next/server";
import { normalizeProjectOtStart } from "@/app/lib/hour-split";
import { dbTenant } from "@/app/lib/db";
import { z } from "zod";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { checkEntityUsage, buildUsageError, deleteIfUnused, usageConflictResponse } from "@/app/lib/entity-usage";
import { revalidatePath } from "next/cache";
import { ensureProjectColumns } from "@/app/lib/project-schema";
import { deleteFilesByUrl } from "@/app/lib/storage";
import { zodErrorBody } from "@/app/lib/zod-response";
import { LEN, maxText, requiredText } from "@/app/lib/field-limits";
import { attachmentUrlError } from "@/app/lib/upload-url";

const updateProjectSchema = z.object({
    name: requiredText(LEN.varchar, "Project name"),
    description: maxText(LEN.longText, "Description").optional().nullable().or(z.literal("")),
    location: maxText(LEN.varchar, "Location").optional(),
    billingCycle: z.enum(["HOURLY", "DAILY"]),
    customerId: z.coerce.number(),
    status: z.enum(["ACTIVE", "INACTIVE", "COMPLETED"]).optional(),
    lpoNumber: maxText(LEN.lpoNumber, "LPO number").optional().nullable(),
    lpoAttachmentPath: maxText(LEN.lpoAttachmentPath, "LPO attachment path").optional().nullable(),
    lpoAttachmentName: maxText(LEN.lpoAttachmentName, "LPO attachment name").optional().nullable(),
    fullDayHours: z.coerce.number().min(0).max(24).optional().nullable(),
    overtimeStartsAfter: z.coerce.number().min(0).max(24).optional().nullable(),
});

export async function GET(request, { params }) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await verifySessionPermission(session, "Projects", "View");
    if (!canView)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    await ensureProjectColumns(request);

    const id = parseInt((await params).id);
    const [rows] = await dbTenant(`
        SELECT p.*, c.id as customer_id, c.companyName
        FROM \`projects\` p
        LEFT JOIN \`customers\` c ON c.id = p.customerId
        WHERE p.id = ? LIMIT 1
    `, [id]);
    if (!rows || rows.length === 0)
        return NextResponse.json({ message: "Project not found" }, { status: 404 });

    const row = rows[0];
    return NextResponse.json({
        ...row,
        customer: row.customerId ? { id: row.customer_id, companyName: row.companyName } : null,
    });
}

export async function PUT(request, { params }) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canEdit = await verifySessionPermission(session, "Projects", "Edit");
    if (!canEdit)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt((await params).id);
    try {
        const body = await request.json();
        const data = updateProjectSchema.parse(body);

        const [oldRows] = await dbTenant(`SELECT lpoAttachmentPath FROM \`projects\` WHERE id = ? LIMIT 1`, [id]);
        const oldLpoAttachmentPath = oldRows?.[0]?.lpoAttachmentPath || null;
        const lpoUrlError = attachmentUrlError(data.lpoAttachmentPath, oldLpoAttachmentPath, "LPO attachment");
        if (lpoUrlError) return NextResponse.json({ message: lpoUrlError }, { status: 400 });

        await dbTenant(`
            UPDATE \`projects\` SET name = ?, description = ?, location = ?, billingCycle = ?, customerId = ?, status = ?,
                lpoNumber = ?, lpoAttachmentPath = ?, lpoAttachmentName = ?,
                fullDayHours = ?, overtimeStartsAfter = ?, updatedAt = NOW()
            WHERE id = ?
        `, [data.name, data.description || null, data.location || null, data.billingCycle, data.customerId, data.status || null,
            data.lpoNumber || null, data.lpoAttachmentPath || null, data.lpoAttachmentName || null,
            data.fullDayHours !== undefined ? data.fullDayHours : null,
            normalizeProjectOtStart(data.overtimeStartsAfter), id]);

        if (oldLpoAttachmentPath && oldLpoAttachmentPath !== (data.lpoAttachmentPath || null)) {
            await deleteFilesByUrl([oldLpoAttachmentPath]);
        }

        const [rows] = await dbTenant(`SELECT * FROM \`projects\` WHERE id = ? LIMIT 1`, [id]);
        await logActivity("PROJECT", id, "UPDATE", `Project ${data.name} updated`);
        revalidatePath("/projects");
        revalidatePath(`/projects/${id}`);
        return NextResponse.json(rows[0]);
    } catch (error) {
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        return NextResponse.json({ message: "Error updating project" }, { status: 500 });
    }
}

export async function DELETE(request, { params }) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canDelete = await verifySessionPermission(session, "Projects", "Delete");
    if (!canDelete)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt((await params).id);
    try {
        const { inUse, usedIn, counts } = await checkEntityUsage("project", id);
        if (inUse)
            return NextResponse.json({ message: buildUsageError(usedIn, counts) }, { status: 409 });

        const [projRows] = await dbTenant(`SELECT lpoAttachmentPath FROM \`projects\` WHERE id = ? LIMIT 1`, [id]);
        const lpoAttachmentPath = projRows?.[0]?.lpoAttachmentPath || null;

        await deleteIfUnused({ entityType: "project", table: "projects", id }, async (tx) => {
            await tx.execute(`DELETE FROM \`projects\` WHERE id = ?`, [id]);
        });

        if (lpoAttachmentPath) {
            await deleteFilesByUrl([lpoAttachmentPath]);
        }

        await logActivity("PROJECT", id, "DELETE", `Project ID ${id} deleted`);
        revalidatePath("/projects");
        revalidatePath(`/projects/${id}`);
        return NextResponse.json({ message: "Project deleted successfully" });
    } catch (error) {
        console.error("Error deleting project:", error);
        const conflict = usageConflictResponse(error);
        if (conflict) return conflict;
        return NextResponse.json({ message: "Error deleting project" }, { status: 500 });
    }
}

export async function PATCH(request, { params }) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canEdit = await verifySessionPermission(session, "Projects", "Edit");
    if (!canEdit)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt((await params).id);
    try {
        const body = await request.json();
        const data = updateProjectSchema.partial().parse(body);

        const fields = [];
        const values = [];
        if (data.name !== undefined) { fields.push("name = ?"); values.push(data.name); }
        if (data.description !== undefined) { fields.push("description = ?"); values.push(data.description || null); }
        if (data.location !== undefined) { fields.push("location = ?"); values.push(data.location || null); }
        if (data.billingCycle !== undefined) { fields.push("billingCycle = ?"); values.push(data.billingCycle); }
        if (data.customerId !== undefined) { fields.push("customerId = ?"); values.push(data.customerId); }
        if (data.status !== undefined) { fields.push("status = ?"); values.push(data.status); }
        if (data.lpoNumber !== undefined) { fields.push("lpoNumber = ?"); values.push(data.lpoNumber || null); }
        if (data.lpoAttachmentPath !== undefined) { fields.push("lpoAttachmentPath = ?"); values.push(data.lpoAttachmentPath || null); }
        if (data.lpoAttachmentName !== undefined) { fields.push("lpoAttachmentName = ?"); values.push(data.lpoAttachmentName || null); }
        if (data.fullDayHours !== undefined) { fields.push("fullDayHours = ?"); values.push(data.fullDayHours); }
        if (data.overtimeStartsAfter !== undefined) { fields.push("overtimeStartsAfter = ?"); values.push(normalizeProjectOtStart(data.overtimeStartsAfter)); }
        fields.push("updatedAt = NOW()");

        let oldLpoAttachmentPath = null;
        if (data.lpoAttachmentPath !== undefined) {
            const [oldRows] = await dbTenant(`SELECT lpoAttachmentPath FROM \`projects\` WHERE id = ? LIMIT 1`, [id]);
            oldLpoAttachmentPath = oldRows?.[0]?.lpoAttachmentPath || null;
        }

        await dbTenant(`UPDATE \`projects\` SET ${fields.join(", ")} WHERE id = ?`, [...values, id]);

        if (oldLpoAttachmentPath && oldLpoAttachmentPath !== (data.lpoAttachmentPath || null)) {
            await deleteFilesByUrl([oldLpoAttachmentPath]);
        }

        const [rows] = await dbTenant(`SELECT * FROM \`projects\` WHERE id = ? LIMIT 1`, [id]);
        await logActivity("PROJECT", id, "PATCH", `Project ${rows[0]?.name} partially updated`);
        revalidatePath("/projects");
        revalidatePath(`/projects/${id}`);
        return NextResponse.json(rows[0]);
    } catch (error) {
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        return NextResponse.json({ message: "Error updating project" }, { status: 500 });
    }
}
