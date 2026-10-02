import * as z from "zod";
import { isSafeUploadUrl } from "@/app/lib/file-storage";

export const LABOUR_PERSON_STATUSES = ["ACTIVE", "INACTIVE", "DISABLED", "BLOCKED", "ON_LEAVE"];

// Quantity mode (labour pool): one row = a labour type with a headcount and a day rate.
export const labourQuantitySchema = z.object({
    labourType: z.string().min(1),
    totalQuantity: z.number().min(0),
    costPerDay: z.number().min(0),
    status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
    remarks: z.string().optional().nullable(),
});

// Person mode: one row = one named labourer, billed hourly like an operator.
export const labourPersonSchema = z.object({
    name: z.string().trim().min(1),
    nationalityId: z.number().optional().nullable(),
    // Required, same as the form (and the operator form): the name + phone pair is also the
    // duplicate-person key (see findDuplicateLabourPerson).
    phoneNumber: z.string({ required_error: "Phone number is required" }).trim().min(1, "Phone number is required"),
    phoneCountryCode: z.string().optional().nullable(),
    email: z.string().email().optional().nullable().or(z.literal("")),
    address: z.string().optional().nullable(),
    status: z.enum(LABOUR_PERSON_STATUSES),
    baseRateType: z.literal("HOURLY").default("HOURLY"),
    // Must be > 0: a zero rate would be snapshotted onto every time log and bill nothing.
    hourlyRate: z.number().positive("Hourly rate must be greater than 0"),
    documents: z.array(z.object({
        id: z.number().optional(),
        documentTypeId: z.number(),
        name: z.string().optional().nullable(),
        // Same-origin /api/uploads/... path only (stored-XSS guard, same as operators).
        url: z.string().refine(isSafeUploadUrl, "Invalid document URL"),
        expiryDate: z.string().optional().nullable(),
    })).optional(),
});

/**
 * Active person-mode labourer with the same name (case-insensitive) and phone number, or null.
 * `excludeId` skips the record being edited. Inactive/disabled records are ignored so a
 * labourer can be re-added after being deactivated.
 */
export async function findDuplicateLabourPerson(runner, { name, phoneNumber, excludeId = null }) {
    const params = [String(name || "").trim(), String(phoneNumber || "").trim()];
    let sql = `SELECT id, labourType FROM \`labours\`
               WHERE labourMode = 'PERSON' AND status NOT IN ('INACTIVE', 'DISABLED')
                 AND LOWER(TRIM(labourType)) = LOWER(?) AND TRIM(COALESCE(phoneNumber, '')) = ?`;
    if (excludeId !== null && excludeId !== undefined) { sql += " AND id != ?"; params.push(excludeId); }
    const [rows] = await runner(sql + " LIMIT 1", params);
    return rows?.[0] || null;
}
