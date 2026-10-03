import { NextResponse } from "next/server";
import { z } from "zod";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { checkEntityUsage, buildUsageError, deleteIfUnused, usageConflictResponse } from "@/app/lib/entity-usage";
import { revalidatePath } from "next/cache";
import { ensureCustomerColumns, customerUpdateSchema } from "@/app/lib/customer-schema";
import { deleteFilesByUrl } from "@/app/lib/storage";
import { zodErrorBody } from "@/app/lib/zod-response";

export async function GET(request, props) {
    const params = await props.params;
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const allowed = await verifySessionPermission(session, "Customers", "View");
    if (!allowed)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    await ensureCustomerColumns(request);

    const id = parseInt(params.id);
    const [cRows] = await dbTenant(`SELECT * FROM \`customers\` WHERE id = ? LIMIT 1`, [id]);
    if (!cRows || cRows.length === 0)
        return NextResponse.json({ message: "Customer not found" }, { status: 404 });

    const [contacts] = await dbTenant(`SELECT * FROM \`contact_persons\` WHERE customerId = ?`, [id]);
    const [documents] = await dbTenant(`SELECT * FROM \`customer_documents\` WHERE customerId = ?`, [id]);
    const [projects] = await dbTenant(`SELECT * FROM \`projects\` WHERE customerId = ?`, [id]);

    return NextResponse.json({
        ...cRows[0],
        contacts: contacts || [],
        documents: documents || [],
        projects: projects || [],
    });
}

export async function PUT(request, props) {
    const params = await props.params;
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const allowed = await verifySessionPermission(session, "Customers", "Edit");
    if (!allowed)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    await ensureCustomerColumns(request);

    const id = parseInt(params.id);

    try {
        const rawBody = await request.json();
        const body = customerUpdateSchema.parse(rawBody);

        const [existing] = await dbTenant(`SELECT id, companyName FROM \`customers\` WHERE id = ? LIMIT 1`, [id]);
        if (!existing || existing.length === 0)
            return NextResponse.json({ message: "Customer not found" }, { status: 404 });

        const [oldDocRows] = await dbTenant(`SELECT url FROM \`customer_documents\` WHERE customerId = ?`, [id]);
        const oldDocUrls = (oldDocRows || []).map((d) => d.url).filter(Boolean);

        await withTenantTransaction(async (tx) => {
            // Update main customer record
            const fields = [];
            const values = [];
            if (body.companyName !== undefined) { fields.push("companyName = ?"); values.push(body.companyName); }
            if (body.address !== undefined) { fields.push("address = ?"); values.push(body.address); }
            if (body.email !== undefined) { fields.push("email = ?"); values.push(body.email || null); }
            if (body.website !== undefined) { fields.push("website = ?"); values.push(body.website || null); }
            if (body.phone !== undefined) { fields.push("phone = ?"); values.push(body.phone || null); }
            if (body.phoneCountryCode !== undefined) { fields.push("phoneCountryCode = ?"); values.push(body.phoneCountryCode || '+971'); }
            if (body.trn !== undefined) { fields.push("trn = ?"); values.push(body.trn || null); }
            if (body.status !== undefined) { fields.push("status = ?"); values.push(body.status); }
            fields.push("updatedAt = NOW()");

            if (fields.length > 1) {
                await tx.execute(`UPDATE \`customers\` SET ${fields.join(", ")} WHERE id = ?`, [...values, id]);
            }

            // Replace contacts if provided
            if (Array.isArray(body.contacts)) {
                await tx.execute(`DELETE FROM \`contact_persons\` WHERE customerId = ?`, [id]);
                for (const c of body.contacts) {
                    await tx.execute(
                        `INSERT INTO \`contact_persons\` (customerId, name, designation, email, phone, phoneCountryCode, isPrimary) VALUES (?, ?, ?, ?, ?, ?, ?)`,
                        [id, c.name, c.designation || null, c.email || null, c.phone || null, c.phoneCountryCode || '+971', c.isPrimary ? 1 : 0]
                    );
                }
            }

            // Replace documents if provided
            if (Array.isArray(body.documents)) {
                await tx.execute(`DELETE FROM \`customer_documents\` WHERE customerId = ?`, [id]);
                for (const d of body.documents) {
                    await tx.execute(
                        `INSERT INTO \`customer_documents\` (customerId, name, url, expiryDate, createdAt) VALUES (?, ?, ?, ?, NOW())`,
                        [id, d.name || "", d.url, d.expiryDate ? new Date(d.expiryDate) : null]
                    );
                }
            }
        });

        if (Array.isArray(body.documents)) {
            const newDocUrls = new Set(body.documents.map((d) => d.url).filter(Boolean));
            const removedDocUrls = oldDocUrls.filter((u) => !newDocUrls.has(u));
            if (removedDocUrls.length > 0) {
                await deleteFilesByUrl(removedDocUrls);
            }
        }

        const [updRows] = await dbTenant(`SELECT * FROM \`customers\` WHERE id = ? LIMIT 1`, [id]);
        const [contacts] = await dbTenant(`SELECT * FROM \`contact_persons\` WHERE customerId = ?`, [id]);
        const [documents] = await dbTenant(`SELECT * FROM \`customer_documents\` WHERE customerId = ?`, [id]);

        await logActivity("CUSTOMER", id, "UPDATE", `Updated customer: ${updRows[0].companyName}`);
        revalidatePath("/customers");
        revalidatePath(`/customers/${id}`);

        return NextResponse.json({
            ...updRows[0],
            contacts: contacts || [],
            documents: documents || [],
        });
    } catch (error) {
        if (error instanceof z.ZodError) {
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        }
        if (error?.code === "ER_DUP_ENTRY" || error?.errno === 1062) {
            // UNIQUE(companyName) (and customerCode) - say so instead of a generic 500.
            const name = String(error?.sqlMessage || error?.message || "").includes("customerCode") ? "customer code" : "company name";
            return NextResponse.json({ message: `A customer with this ${name} already exists.` }, { status: 409 });
        }
        console.error("Error updating customer:", error);
        return NextResponse.json({ message: "Error updating customer" }, { status: 500 });
    }
}

export async function DELETE(request, props) {
    const params = await props.params;
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const allowed = await verifySessionPermission(session, "Customers", "Delete");
    if (!allowed)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    await ensureCustomerColumns(request);

    const id = parseInt(params.id);
    try {
        const [cRows] = await dbTenant(`SELECT companyName, customerCode FROM \`customers\` WHERE id = ? LIMIT 1`, [id]);
        if (!cRows || cRows.length === 0)
            return NextResponse.json({ message: "Customer not found" }, { status: 404 });
        const customer = cRows[0];

        const { inUse, usedIn, counts } = await checkEntityUsage("customer", id);
        if (inUse)
            return NextResponse.json({ message: buildUsageError(usedIn, counts) }, { status: 409 });

        const [docRows] = await dbTenant(`SELECT url FROM \`customer_documents\` WHERE customerId = ?`, [id]);
        const docUrls = (docRows || []).map((d) => d.url).filter(Boolean);

        await deleteIfUnused({ entityType: "customer", table: "customers", id }, async (tx) => {
            await tx.execute(`DELETE FROM \`contact_persons\` WHERE customerId = ?`, [id]);
            await tx.execute(`DELETE FROM \`customer_documents\` WHERE customerId = ?`, [id]);
            await tx.execute(`DELETE FROM \`customers\` WHERE id = ?`, [id]);
        });

        if (docUrls.length > 0) {
            await deleteFilesByUrl(docUrls);
        }

        await logActivity("CUSTOMER", id, "DELETE", `Deleted customer: ${customer.companyName} (${customer.customerCode})`);
        revalidatePath("/customers");
        revalidatePath(`/customers/${id}`);

        return NextResponse.json({ message: "Customer deleted successfully." });
    } catch (error) {
        console.error("Error deleting customer:", error);
        const conflict = usageConflictResponse(error);
        if (conflict) return conflict;
        return NextResponse.json({ message: "Error deleting customer" }, { status: 500 });
    }
}
