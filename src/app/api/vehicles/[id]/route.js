import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { hasActiveVehicleBlock, isTakingOutOfService, VEHICLE_IN_USE_MESSAGE } from "@/app/lib/resource-status-guard";
import { z } from "zod";
import { autoCompleteMaintenances } from "@/app/lib/maintenance-utils";
import { checkEntityUsage, buildUsageError, deleteIfUnused, usageConflictResponse } from "@/app/lib/entity-usage";
import { ensureVehicleDocumentsSchema } from "@/app/lib/vehicle-documents-schema";
import { revalidatePath } from "next/cache";
import { deleteFilesByUrl } from "@/app/lib/storage";
import { isSafeUploadUrl } from "@/app/lib/file-storage";
import { zodErrorBody } from "@/app/lib/zod-response";
import { ensureVehiclePayoutColumns, payoutTermsShape, payoutTermsValues, applyOwnerSnapshot } from "@/app/lib/vehicle-payout-columns";
import { LEN, MAX_MONEY, maxText, moneyNumber, dateRangeError } from "@/app/lib/field-limits";
import { findDuplicateByKey, normalizeDupKey } from "@/app/lib/duplicate-guards";

const vehicleSchema = z.object({
    typeId: z.number(),
    brandId: z.number().optional().nullable(),
    modelId: z.number().optional().nullable(),
    manufacturingYear: z.number().min(1900).max(2200, "Manufacturing year must be at most 2200"),
    regNo: maxText(LEN.varchar, "Registration number").optional().nullable(),
    registrationDate: z.string().optional().nullable(),
    registrationExpiry: z.string().optional().nullable(),
    registrationAuthorityId: z.number().optional().nullable(),
    countryOfRegistration: maxText(LEN.varchar, "Country of registration").default("UAE"),
    status: z.enum(["ACTIVE", "UNDER_MAINTENANCE", "EXPIRED_REGISTRATION", "INACTIVE"]).optional().default("ACTIVE"),
    ownership: z.enum(["OWN", "THIRD_PARTY"]).default("OWN"),
    thirdPartyOwnerName: maxText(LEN.varchar, "Owner name").optional().nullable().or(z.literal("")),
    thirdPartyOwnerCompany: maxText(LEN.varchar, "Owner company").optional().nullable().or(z.literal("")),
    thirdPartyContact: maxText(LEN.varchar, "Owner contact").optional().nullable().or(z.literal("")),
    thirdPartyEmail: z.string().email().refine((s) => [...s].length <= LEN.varchar, "Owner email must be at most 191 characters").optional().nullable().or(z.literal("")),
    thirdPartyAgreementName: maxText(LEN.varchar, "Agreement name").optional().nullable().or(z.literal("")),
    thirdPartyContractStart: z.string().optional().nullable(),
    thirdPartyContractEnd: z.string().optional().nullable(),
    ...payoutTermsShape,
    baseRentType: z.enum(["HOURLY", "DAILY", "MONTHLY"]).default("DAILY"),
    baseRentAmount: moneyNumber("Base rent amount"),
    defaultRentCycle: z.enum(["HOURLY", "DAILY"]).default("DAILY"),
    fuelType: maxText(LEN.varchar, "Fuel type").optional().nullable(),
    capacity: z.number().max(MAX_MONEY, `Capacity must be at most ${MAX_MONEY}`).optional().nullable(),
    remarks: maxText(LEN.longText, "Remarks").optional().nullable(),
    documents: z.array(z.object({
        documentTypeId: z.coerce.number().min(1, "Document Type is required"),
        name: z.string().optional().nullable(),
        // Must be a same-origin /api/uploads/... path from our own upload endpoint — an
        // unrestricted string here is a stored-XSS vector once rendered in a plain <a href>.
        url: z.string().refine(isSafeUploadUrl, "Invalid document URL"),
        expiryDate: z.string().optional().nullable(),
    })).optional(),
}).refine((v) => v.ownership !== "THIRD_PARTY" || !dateRangeError(v.thirdPartyContractStart, v.thirdPartyContractEnd), {
    message: "Contract end date cannot be before contract start date",
    path: ["thirdPartyContractEnd"],
});

async function fetchVehicleById(id) {
    await ensureVehicleDocumentsSchema();
    const [rows] = await dbTenant(
        `SELECT v.*,
                vt.name as vehicleType_name, vt.id as vehicleType_id,
                b.name as brand_name, b.id as brand_id,
                m.name as model_name, m.id as model_id,
                ra.name as registrationAuthority_name, ra.id as registrationAuthority_id
         FROM \`vehicles\` v
         LEFT JOIN \`vehicle_types\` vt ON vt.id = v.typeId
         LEFT JOIN \`vehicle_brands\` b ON b.id = v.brandId
         LEFT JOIN \`vehicle_models\` m ON m.id = v.modelId
         LEFT JOIN \`registration_authorities\` ra ON ra.id = v.registrationAuthorityId
         WHERE v.id = ? LIMIT 1`,
        [id]
    );
    const v = rows?.[0];
    if (!v) return null;
    const [docs] = await dbTenant(`
        SELECT vd.*, dt.name as documentTypeName
        FROM \`vehicle_documents\` vd
        LEFT JOIN \`document_types\` dt ON dt.id = vd.documentTypeId
        WHERE vd.vehicleId = ?
    `, [id]);
    return {
        ...v,
        vehicleType: { id: v.vehicleType_id, name: v.vehicleType_name },
        brand: { id: v.brand_id, name: v.brand_name },
        model: { id: v.model_id, name: v.model_name },
        registrationAuthority: { id: v.registrationAuthority_id, name: v.registrationAuthority_name },
        documents: docs || [],
    };
}

export async function GET(request, props) {
    const params = await props.params;
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await verifySessionPermission(session, "Vehicles", "View");
    if (!canView)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt(params.id);
    if (isNaN(id))
        return NextResponse.json({ message: "Invalid ID" }, { status: 400 });

    const vehicle = await fetchVehicleById(id);
    if (!vehicle)
        return NextResponse.json({ message: "Vehicle not found" }, { status: 404 });
    return NextResponse.json(vehicle);
}

export async function PUT(request, props) {
    try {
        const params = await props.params;
        const session = await getSession();
        if (!session)
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Vehicles", "Edit");
        if (!canEdit)
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const id = parseInt(params.id);
        const body = await request.json();
        const data = vehicleSchema.parse(body);
        await ensureVehiclePayoutColumns();
        await applyOwnerSnapshot(data);

        // Get existing status to detect changes
        const [existingRows] = await dbTenant(`SELECT status, regNo FROM \`vehicles\` WHERE id = ? LIMIT 1`, [id]);
        const existingVehicle = existingRows?.[0] || null;

        // Duplicate plate check on edit (create already had one). Only when the plate actually
        // changed, so a vehicle that already shares a plate with another legacy row can still be
        // edited for other fields.
        if (data.regNo && normalizeDupKey(data.regNo) !== normalizeDupKey(existingVehicle?.regNo)) {
            const [plateRows] = await dbTenant("SELECT id, vehicleCode, regNo FROM `vehicles` WHERE `regNo` IS NOT NULL AND `regNo` != '' AND id != ?", [id]);
            const dup = findDuplicateByKey(plateRows, "regNo", data.regNo);
            if (dup) {
                return NextResponse.json({ message: `A vehicle with registration number "${data.regNo}" already exists (${dup.vehicleCode}).` }, { status: 409 });
            }
        }

        // Same guard as vehicles/[id]/status: don't take a vehicle out of ACTIVE while a live
        // assignment block uses it (only when the status actually changes; reactivation is fine).
        if (existingVehicle && isTakingOutOfService(existingVehicle.status, data.status) && await hasActiveVehicleBlock(id)) {
            return NextResponse.json({ message: VEHICLE_IN_USE_MESSAGE }, { status: 409 });
        }

        const [oldDocRows] = await dbTenant(`SELECT url FROM \`vehicle_documents\` WHERE vehicleId = ?`, [id]);
        const oldDocUrls = (oldDocRows || []).map((d) => d.url).filter(Boolean);

        await withTenantTransaction(async (tx) => {
            await tx.execute(
                `UPDATE \`vehicles\` SET
                    typeId = ?, brandId = ?, modelId = ?, manufacturingYear = ?,
                    regNo = ?, registrationDate = ?, registrationExpiry = ?,
                    registrationAuthorityId = ?, countryOfRegistration = ?,
                    status = ?, ownership = ?,
                    thirdPartyOwnerName = ?, thirdPartyOwnerCompany = ?,
                    thirdPartyContact = ?, thirdPartyEmail = ?,
                    thirdPartyAgreementName = ?,
                    thirdPartyContractStart = ?, thirdPartyContractEnd = ?,
                    supplierId = ?, payoutMethod = ?, payoutRateType = ?,
                    payoutRate = ?, payoutPercentage = ?, payoutMonthlyAmount = ?,
                    baseRentType = ?, baseRentAmount = ?, defaultRentCycle = ?,
                    fuelType = ?, capacity = ?, remarks = ?,
                    updatedAt = NOW()
                 WHERE id = ?`,
                [
                    data.typeId, data.brandId || null, data.modelId || null, data.manufacturingYear,
                    data.regNo || null,
                    data.registrationDate ? new Date(data.registrationDate) : null,
                    data.registrationExpiry ? new Date(data.registrationExpiry) : null,
                    data.registrationAuthorityId || null, data.countryOfRegistration,
                    data.status, data.ownership,
                    data.thirdPartyOwnerName || null, data.thirdPartyOwnerCompany || null,
                    data.thirdPartyContact || null,
                    data.thirdPartyEmail === "" ? null : data.thirdPartyEmail,
                    data.thirdPartyAgreementName || null,
                    data.thirdPartyContractStart ? new Date(data.thirdPartyContractStart) : null,
                    data.thirdPartyContractEnd ? new Date(data.thirdPartyContractEnd) : null,
                    ...payoutTermsValues(data),
                    data.baseRentType, data.baseRentAmount, data.defaultRentCycle,
                    data.fuelType || null, data.capacity || null, data.remarks || null,
                    id,
                ]
            );

            // Replace documents
            await tx.execute(`DELETE FROM \`vehicle_documents\` WHERE vehicleId = ?`, [id]);
            if (data.documents?.length > 0) {
                for (const d of data.documents) {
                    await tx.execute(
                        `INSERT INTO \`vehicle_documents\` (documentTypeId, name, url, expiryDate, vehicleId, createdAt) VALUES (?, ?, ?, ?, ?, NOW())`,
                        [d.documentTypeId, d.name || null, d.url, d.expiryDate ? new Date(d.expiryDate) : null, id]
                    );
                }
            }
        });

        // Best-effort cleanup of documents that were removed/replaced — after
        // commit so a storage hiccup can't roll back the DB write.
        const newDocUrls = new Set((data.documents || []).map((d) => d.url).filter(Boolean));
        const removedDocUrls = oldDocUrls.filter((u) => !newDocUrls.has(u));
        if (removedDocUrls.length > 0) {
            await deleteFilesByUrl(removedDocUrls);
        }

        // Auto-complete maintenances if reactivated
        if (existingVehicle?.status === "UNDER_MAINTENANCE" && data.status === "ACTIVE") {
            const completedCount = await autoCompleteMaintenances(id);
            if (completedCount > 0) {
                await logActivity("MAINTENANCE", id, "AUTO_COMPLETE", `Auto-completed ${completedCount} maintenance(s) when vehicle reactivated`);
            }
        }

        await logActivity("VEHICLE", id, "UPDATE", `Updated vehicle ID: ${id}`);

        const updated = await fetchVehicleById(id);
        revalidatePath("/vehicles");
        revalidatePath(`/vehicles/${id}`);
        return NextResponse.json(updated);
    } catch (error) {
        if (error instanceof z.ZodError) {
            return NextResponse.json(zodErrorBody(error, "Validation failed"), { status: 400 });
        }
        if (error?.code === "ER_DUP_ENTRY" || error?.errno === 1062) {
            // Database-level unique index (db_scripts/check-duplicate-integrity.js --apply-unique) caught a racing duplicate.
            return NextResponse.json({ message: "A vehicle with this registration number (or code) already exists." }, { status: 409 });
        }
        console.error("Error updating vehicle:", error);
        return NextResponse.json({ message: "Error updating vehicle" }, { status: 500 });
    }
}

export async function DELETE(request, props) {
    const params = await props.params;
    try {
        const session = await getSession();
        if (!session)
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canDelete = await verifySessionPermission(session, "Vehicles", "Delete");
        if (!canDelete)
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const id = parseInt(params.id);
        if (isNaN(id))
            return NextResponse.json({ message: "Invalid ID" }, { status: 400 });

        const [vehicleRows] = await dbTenant(`SELECT * FROM \`vehicles\` WHERE id = ? LIMIT 1`, [id]);
        const vehicle = vehicleRows?.[0];
        if (!vehicle)
            return NextResponse.json({ message: "Vehicle not found" }, { status: 404 });

        const { inUse, usedIn, counts } = await checkEntityUsage("vehicle", id);
        if (inUse)
            return NextResponse.json({ message: buildUsageError(usedIn, counts) }, { status: 409 });

        const [docRows] = await dbTenant(`SELECT url FROM \`vehicle_documents\` WHERE vehicleId = ?`, [id]);
        const docUrls = (docRows || []).map((d) => d.url).filter(Boolean);

        // Usage re-checked atomically (parent row locked) right before the delete.
        await deleteIfUnused({ entityType: "vehicle", table: "vehicles", id }, async (tx) => {
            await tx.execute(`DELETE FROM \`vehicle_documents\` WHERE vehicleId = ?`, [id]);
            await tx.execute(`DELETE FROM \`vehicles\` WHERE id = ?`, [id]);
        });

        if (docUrls.length > 0) {
            await deleteFilesByUrl(docUrls);
        }

        await logActivity("VEHICLE", id, "DELETE", `Deleted vehicle ${vehicle.vehicleCode}`);
        revalidatePath("/vehicles");
        revalidatePath(`/vehicles/${id}`);
        return NextResponse.json({ message: "Vehicle deleted" });
    } catch (error) {
        console.error("Error deleting vehicle:", error);
        const conflict = usageConflictResponse(error);
        if (conflict) return conflict;
        return NextResponse.json({ message: "Error deleting vehicle. It may have active dependencies." }, { status: 500 });
    }
}
