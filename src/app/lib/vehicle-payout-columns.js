import { dbTenant } from "@/app/lib/db";
import { z } from "zod";
import { isOwnerModuleEnabled } from "@/app/lib/owner-module";

// Owner link + optional payout-term overrides on a THIRD_PARTY vehicle (NULL = inherit owner / company default).
// Added lazily so a vehicle save keeps working on a database the 3.34 migration has not reached yet.
const COLUMNS = [
    ["supplierId", "INT NULL DEFAULT NULL"],
    ["payoutMethod", "ENUM('FIXED_RATE','PERCENT_OF_BILLED','FIXED_MONTHLY') NULL DEFAULT NULL"],
    ["payoutRateType", "ENUM('DAILY','HOURLY') NULL DEFAULT NULL"],
    ["payoutRate", "DECIMAL(12,2) NULL DEFAULT NULL"],
    ["payoutPercentage", "DECIMAL(6,2) NULL DEFAULT NULL"],
    ["payoutMonthlyAmount", "DECIMAL(12,2) NULL DEFAULT NULL"],
];

async function ensureVehiclePayoutColumnsOnce() {
    const [rows] = await dbTenant(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'vehicles'
           AND COLUMN_NAME IN (${COLUMNS.map(() => "?").join(",")})`,
        COLUMNS.map(([c]) => c)
    );
    const existing = new Set((rows || []).map((r) => r.COLUMN_NAME));
    if (!existing.has("supplierId")) await dbTenant("ALTER TABLE `vehicles` ADD COLUMN `supplierId` INT NULL DEFAULT NULL");
    if (!existing.has("payoutMethod")) await dbTenant("ALTER TABLE `vehicles` ADD COLUMN `payoutMethod` ENUM('FIXED_RATE','PERCENT_OF_BILLED','FIXED_MONTHLY') NULL DEFAULT NULL");
    if (!existing.has("payoutRateType")) await dbTenant("ALTER TABLE `vehicles` ADD COLUMN `payoutRateType` ENUM('DAILY','HOURLY') NULL DEFAULT NULL");
    if (!existing.has("payoutRate")) await dbTenant("ALTER TABLE `vehicles` ADD COLUMN `payoutRate` DECIMAL(12,2) NULL DEFAULT NULL");
    if (!existing.has("payoutPercentage")) await dbTenant("ALTER TABLE `vehicles` ADD COLUMN `payoutPercentage` DECIMAL(6,2) NULL DEFAULT NULL");
    if (!existing.has("payoutMonthlyAmount")) await dbTenant("ALTER TABLE `vehicles` ADD COLUMN `payoutMonthlyAmount` DECIMAL(12,2) NULL DEFAULT NULL");
}

// Runs at most once per process; a failure is logged and retried on the next call (a vehicle save must not die because
// a lazy migration could not run).
let ensurePromise = null;
export function ensureVehiclePayoutColumns() {
    if (!ensurePromise) {
        ensurePromise = ensureVehiclePayoutColumnsOnce().catch((err) => {
            ensurePromise = null;
            console.error("[vehicle-payout-columns] lazy column ensure failed:", err?.message || err);
        });
    }
    return ensurePromise;
}

const blank = (v) => (v === "" || v === undefined ? null : v);
const optNum = (max) => z.preprocess(blank, z.coerce.number().min(0).max(max).nullable()).optional();
const optEnum = (values) => z.preprocess(blank, z.enum(values).nullable()).optional();

// Zod fields shared by the vehicle create / update bodies.
export const payoutTermsShape = {
    supplierId: z.preprocess(blank, z.coerce.number().int().positive().nullable()).optional(),
    payoutMethod: optEnum(["FIXED_RATE", "PERCENT_OF_BILLED", "FIXED_MONTHLY"]),
    payoutRateType: optEnum(["DAILY", "HOURLY"]),
    payoutRate: optNum(9999999999),
    payoutPercentage: optNum(100),
    payoutMonthlyAmount: optNum(9999999999),
};

// Column values in the order supplierId, payoutMethod, payoutRateType, payoutRate, payoutPercentage, payoutMonthlyAmount.
// Only a THIRD_PARTY vehicle keeps them; switching a vehicle back to OWN clears the owner link and overrides.
export function payoutTermsValues(data) {
    if (data.ownership !== "THIRD_PARTY") return [null, null, null, null, null, null];
    return [
        data.supplierId ?? null, data.payoutMethod ?? null, data.payoutRateType ?? null,
        data.payoutRate ?? null, data.payoutPercentage ?? null, data.payoutMonthlyAmount ?? null,
    ];
}

// A third-party vehicle is linked to its owner in Owners & Suppliers; the owner's name / company / contact / email are copied onto
// the vehicle (the columns the vehicle page, quick view and imports already read), so they are maintained in one place only.
// A vehicle with no owner link keeps whatever free-text owner details it already has.
export async function applyOwnerSnapshot(data) {
    if (data.ownership !== "THIRD_PARTY" || !data.supplierId) return;
    // With owner management off the owner fields are plain text the user edits on the vehicle itself: never overwrite them.
    if (!(await isOwnerModuleEnabled())) return;
    const [rows] = await dbTenant("SELECT name, company, contact, email FROM `suppliers` WHERE id = ? LIMIT 1", [data.supplierId]);
    const owner = rows?.[0];
    if (!owner) return;
    data.thirdPartyOwnerName = owner.name;
    data.thirdPartyOwnerCompany = owner.company || null;
    data.thirdPartyContact = owner.contact || null;
    data.thirdPartyEmail = owner.email || null;
}
