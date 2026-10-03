import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { z } from "zod";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { ensureCustomerColumns } from "@/app/lib/customer-schema";
import { revalidatePath } from "next/cache";
import { isSafeUploadUrl } from "@/app/lib/file-storage";
import { zodErrorBody } from "@/app/lib/zod-response";
import { LEN, maxText, requiredText } from "@/app/lib/field-limits";
import { escapeLike } from "@/app/lib/sql-like";

const contactSchema = z.object({
    name: requiredText(LEN.varchar, "Contact name"),
    designation: maxText(LEN.varchar, "Designation").optional(),
    email: maxText(LEN.varchar, "Contact email").optional().or(z.literal("")),
    phone: maxText(LEN.varchar, "Contact phone").optional(),
    phoneCountryCode: maxText(LEN.countryCode, "Phone country code").optional(),
    isPrimary: z.coerce.boolean().default(false),
});
const documentSchema = z.object({
    name: z.string().optional(),
    // Must be a same-origin /api/uploads/... path from our own upload endpoint — an unrestricted
    // string here is a stored-XSS vector (e.g. a javascript: URL) once rendered in a plain <a href>.
    url: z.string().min(1).refine(isSafeUploadUrl, "Invalid document URL"),
    expiryDate: z.string().optional().nullable(),
});
const createCustomerSchema = z.object({
    companyName: requiredText(LEN.varchar, "Company name"),
    address: maxText(LEN.varchar, "Address").optional(),
    email: maxText(LEN.varchar, "Email").optional().or(z.literal("")),
    website: maxText(LEN.varchar, "Website").optional(),
    phone: maxText(LEN.varchar, "Phone").optional(),
    phoneCountryCode: maxText(LEN.countryCode, "Phone country code").optional(),
    trn: maxText(LEN.trn, "TRN").optional().nullable(),
    status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
    contacts: z.array(contactSchema).optional(),
    documents: z.array(documentSchema).optional(),
});

export async function GET(request) {
    try {
        const session = await getSession();
        if (!session)
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const allowed = (await verifySessionPermission(session, "Customers", "View")) || (await verifySessionPermission(session, "Reports", "View")); // Reports-only roles need this list for report filter dropdowns
        if (!allowed)
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        await ensureCustomerColumns(request);

        const { searchParams } = new URL(request.url);
        const status = searchParams.get("status");
        const hasActiveAssignments = searchParams.get("hasActiveAssignments") === "true";
        const page = parseInt(searchParams.get("page") || "0");
        const perPage = Math.min(Math.max(parseInt(searchParams.get("perPage") || "25") || 25, 1), 100);
        const search = (searchParams.get("search") || "").trim();

        let sql = `
            SELECT c.*,
                   COUNT(DISTINCT p.id) as projectCount
            FROM \`customers\` c
            LEFT JOIN \`projects\` p ON p.customerId = c.id
        `;
        const params = [];
        const conditions = [];

        if (status) {
            conditions.push("c.status = ?");
            params.push(status);
        }
        if (hasActiveAssignments) {
            conditions.push(`EXISTS (
                SELECT 1 FROM \`assignments\` a
                JOIN \`projects\` ap ON ap.id = a.projectId
                WHERE ap.customerId = c.id AND a.status IN ('ACTIVE', 'COMPLETED')
            )`);
        }
        if (search) {
            conditions.push(`(
                c.customerCode LIKE ? OR c.companyName LIKE ? OR c.email LIKE ? OR c.phone LIKE ?
                OR EXISTS (SELECT 1 FROM \`contact_persons\` cp WHERE cp.customerId = c.id AND cp.name LIKE ?)
            )`);
            const s = `%${escapeLike(search)}%`;
            params.push(s, s, s, s, s);
        }
        if (conditions.length > 0) sql += " WHERE " + conditions.join(" AND ");
        sql += " GROUP BY c.id ORDER BY c.companyName ASC, c.id ASC";

        let total = null;
        if (page > 0) {
            const [[countRow]] = await dbTenant(
                `SELECT COUNT(*) as total FROM (${sql}) as counted`,
                params
            );
            total = Number(countRow.total);
            const offset = (page - 1) * perPage;
            sql += ` LIMIT ${perPage} OFFSET ${offset}`;
        }

        const [customers] = await dbTenant(sql, params);

        const customerIds = (customers || []).map((c) => c.id);
        const contactsByCustomer = {};
        if (customerIds.length > 0) {
            const placeholders = customerIds.map(() => "?").join(",");
            const [allContacts] = await dbTenant(`SELECT * FROM \`contact_persons\` WHERE customerId IN (${placeholders})`, customerIds);
            for (const contact of allContacts) {
                if (!contactsByCustomer[contact.customerId]) contactsByCustomer[contact.customerId] = [];
                contactsByCustomer[contact.customerId].push(contact);
            }
        }

        const enriched = (customers || []).map((cust) => ({
            ...cust,
            contacts: contactsByCustomer[cust.id] || [],
            _count: { projects: Number(cust.projectCount) },
        }));

        if (page > 0) {
            return NextResponse.json({ data: enriched, total, page, perPage });
        }
        return NextResponse.json(enriched);
    } catch (error) {
        console.error("Error fetching customers:", error);
        return NextResponse.json({ message: "Error fetching customers" }, { status: 500 });
    }
}
 
export async function POST(request) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    // Creating needs "Add" (what the New page gates on) or "Edit" (the original requirement, kept).
    const allowed = ((await verifySessionPermission(session, "Customers", "Add")) || (await verifySessionPermission(session, "Customers", "Edit")));
    if (!allowed)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });
 
    await ensureCustomerColumns(request);

    try {
        const body = await request.json();
        const data = createCustomerSchema.parse(body);
 
        const customerId = await withTenantTransaction(async (tx) => {
            const { code } = await reserveSequentialCode(tx, {
                tableName: "customer_code_rules",
                createSql: "INSERT INTO `customer_code_rules` (prefix, startingNumber, padding, updatedAt) VALUES (?, ?, ?, NOW())",
                createParams: ["CST", 1001, 4],
                separator: "-",
                entityTableName: "customers",
                entityCodeField: "customerCode",
            });
 
            const [result] = await tx.execute(
                `INSERT INTO \`customers\` (customerCode, companyName, address, email, website, phone, phoneCountryCode, trn, status, createdAt, updatedAt)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
                [code, data.companyName, data.address || null, data.email || null,
                 data.website || null, data.phone || null, data.phoneCountryCode || '+971', data.trn || null, data.status]
            );
            const newId = result.insertId;

            if (data.contacts?.length > 0) {
                for (const contact of data.contacts) {
                    await tx.execute(
                        `INSERT INTO \`contact_persons\` (name, designation, email, phone, phoneCountryCode, isPrimary, customerId)
                         VALUES (?, ?, ?, ?, ?, ?, ?)`,
                        [contact.name, contact.designation || null, contact.email || null,
                         contact.phone || null, contact.phoneCountryCode || '+971', contact.isPrimary ? 1 : 0, newId]
                    );
                }
            }
            if (data.documents?.length > 0) {
                for (const doc of data.documents) {
                    await tx.execute(
                        `INSERT INTO \`customer_documents\` (name, url, expiryDate, customerId, createdAt)
                         VALUES (?, ?, ?, ?, NOW())`,
                        [doc.name || "", doc.url, doc.expiryDate ? new Date(doc.expiryDate) : null, newId]
                    );
                }
            }
            return newId;
        });

        await logActivity("CUSTOMER", customerId, "CREATE", `Created customer ID: ${customerId}`);
        revalidatePath("/customers");
        const [rows] = await dbTenant(`SELECT * FROM \`customers\` WHERE id = ? LIMIT 1`, [customerId]);
        return NextResponse.json(rows?.[0] || { id: customerId });
    } catch (error) {
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Invalid input"), { status: 400 });
        if (error?.code === "ER_DUP_ENTRY" || error?.errno === 1062) {
            // UNIQUE(companyName) (and customerCode) - say so instead of a generic 500.
            const name = String(error?.sqlMessage || error?.message || "").includes("customerCode") ? "customer code" : "company name";
            return NextResponse.json({ message: `A customer with this ${name} already exists.` }, { status: 409 });
        }
        console.error("Error creating customer:", error);
        return NextResponse.json({ message: "Error creating customer" }, { status: 500 });
    }
}
