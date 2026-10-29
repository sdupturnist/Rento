import { z } from "zod";
import { LEN, maxText } from "@/app/lib/field-limits";

const blank = (v) => (v === "" || v === undefined ? null : v);
const optText = (max, label) => z.preprocess(blank, maxText(max, label).nullable()).optional();
const optNum = (max) => z.preprocess(blank, z.coerce.number().min(0).max(max).nullable()).optional();
const optEnum = (values) => z.preprocess(blank, z.enum(values).nullable()).optional();

export const supplierSchema = z.object({
    name: maxText(LEN.varchar, "Name").min(1, "Name is required"),
    company: optText(LEN.varchar, "Company"),
    trn: optText(64, "TRN"),
    contact: optText(LEN.varchar, "Contact"),
    email: z.preprocess(blank, z.string().email().max(LEN.varchar).nullable()).optional(),
    address: optText(1000, "Address"),
    bankName: optText(LEN.varchar, "Bank name"),
    bankAccount: optText(LEN.varchar, "Bank account"),
    iban: optText(64, "IBAN"),
    paymentTermsDays: z.coerce.number().int().min(0).max(365).default(30),
    isVehicleOwner: z.coerce.boolean().default(true),
    status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
    payoutMethod: optEnum(["FIXED_RATE", "PERCENT_OF_BILLED", "FIXED_MONTHLY"]),
    payoutRateType: optEnum(["DAILY", "HOURLY"]),
    payoutRate: optNum(9999999999),
    payoutPercentage: optNum(100),
    payoutMonthlyAmount: optNum(9999999999),
    notes: optText(2000, "Notes"),
});

// Values in the column order used by the INSERT in api/suppliers/route.js (after tenantId, supplierCode).
export function supplierValues(d) {
    const n = (v) => v ?? null;
    return [
        d.name, n(d.company), n(d.trn), n(d.contact), n(d.email), n(d.address), n(d.bankName), n(d.bankAccount), n(d.iban),
        d.paymentTermsDays, d.isVehicleOwner ? 1 : 0, d.status,
        n(d.payoutMethod), n(d.payoutRateType), n(d.payoutRate), n(d.payoutPercentage), n(d.payoutMonthlyAmount), n(d.notes),
    ];
}
