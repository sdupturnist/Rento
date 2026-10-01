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
    name: z.string().min(1),
    nationalityId: z.number().optional().nullable(),
    phoneNumber: z.string().optional().nullable(),
    phoneCountryCode: z.string().optional().nullable(),
    email: z.string().email().optional().nullable().or(z.literal("")),
    address: z.string().optional().nullable(),
    status: z.enum(LABOUR_PERSON_STATUSES),
    baseRateType: z.literal("HOURLY").default("HOURLY"),
    hourlyRate: z.number().min(0),
    documents: z.array(z.object({
        id: z.number().optional(),
        documentTypeId: z.number(),
        name: z.string().optional().nullable(),
        // Same-origin /api/uploads/... path only (stored-XSS guard, same as operators).
        url: z.string().refine(isSafeUploadUrl, "Invalid document URL"),
        expiryDate: z.string().optional().nullable(),
    })).optional(),
});
