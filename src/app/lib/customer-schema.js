import { z } from "zod";
import { getTenantPool } from "@/app/lib/db";
import { isSafeUploadUrl } from "@/app/lib/file-storage";
import { LEN, maxText, requiredText } from "@/app/lib/field-limits";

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

// Mirrors clients/route.js's createCustomerSchema field-for-field, but every field optional —
// PUT is a partial update, unlike POST's full-record create.
export const customerUpdateSchema = z.object({
    companyName: requiredText(LEN.varchar, "Company name").optional(),
    address: maxText(LEN.varchar, "Address").optional(),
    email: maxText(LEN.varchar, "Email").optional().or(z.literal("")),
    website: maxText(LEN.varchar, "Website").optional(),
    phone: maxText(LEN.varchar, "Phone").optional(),
    phoneCountryCode: maxText(LEN.countryCode, "Phone country code").optional(),
    trn: maxText(LEN.trn, "TRN").optional().nullable(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
    contacts: z.array(contactSchema).optional(),
    documents: z.array(documentSchema).optional(),
});

function getTenantSubdomain(request) {
    return request?.headers?.get("x-subdomain") || "admin";
}

export async function ensureCustomerColumns(request) {
    const subdomain = getTenantSubdomain(request);
    const pool = getTenantPool(subdomain);

    const [rows] = await pool.query(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'customers'
           AND COLUMN_NAME IN ('trn')`
    );

    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("trn")) {
        await pool.query("ALTER TABLE `customers` ADD COLUMN `trn` VARCHAR(255) NULL");
    }
}
