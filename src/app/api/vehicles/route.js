import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { z } from "zod";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { ensureVehicleDocumentsSchema } from "@/app/lib/vehicle-documents-schema";
import { revalidatePath } from "next/cache";
import { isSafeUploadUrl } from "@/app/lib/file-storage";
import { zodErrorBody } from "@/app/lib/zod-response";
import { findDuplicateByKey } from "@/app/lib/duplicate-guards";
import { LEN, MAX_MONEY, maxText, moneyNumber, dateRangeError } from "@/app/lib/field-limits";
import { escapeLike } from "@/app/lib/sql-like";
import { ensureVehiclePayoutColumns, payoutTermsShape, payoutTermsValues, applyOwnerSnapshot } from "@/app/lib/vehicle-payout-columns";

const vehicleSchema = z.object({
    // Required: leaving this optional let a request that omitted it (or whose selected rule
    // had since been deleted) fall through to reserveSequentialCode's undocumented "no recordId"
    // fallback, which locks and uses an arbitrary vehicle_code_rules row via LIMIT 1 FOR UPDATE
    // instead of the specific prefix the caller intended.
    prefixRuleId: z.number({ required_error: "prefixRuleId is required" }),
    typeId: z.number(),
    brandId: z.number().optional(),
    modelId: z.number().optional(),
    manufacturingYear: z.number().min(1900).max(2200, "Manufacturing year must be at most 2200"),
    regNo: maxText(LEN.varchar, "Registration number").optional(),
    registrationDate: z.string().optional().nullable(),
    registrationExpiry: z.string().optional().nullable(),
    registrationAuthorityId: z.number().optional(),
    countryOfRegistration: maxText(LEN.varchar, "Country of registration").default("UAE"),
    status: z.enum(["ACTIVE", "UNDER_MAINTENANCE", "INACTIVE"]).optional().default("ACTIVE"), // EXPIRED is derived
    ownership: z.enum(["OWN", "THIRD_PARTY"]).default("OWN"),
    // Third Party
    thirdPartyOwnerName: maxText(LEN.varchar, "Owner name").optional().nullable().or(z.literal("")),
    thirdPartyOwnerCompany: maxText(LEN.varchar, "Owner company").optional().nullable().or(z.literal("")),
    thirdPartyContact: maxText(LEN.varchar, "Owner contact").optional().nullable().or(z.literal("")),
    thirdPartyEmail: z.string().email().refine((s) => [...s].length <= LEN.varchar, "Owner email must be at most 191 characters").optional().nullable().or(z.literal("")),
    thirdPartyAgreementName: maxText(LEN.varchar, "Agreement name").optional().nullable().or(z.literal("")),
    thirdPartyContractStart: z.string().optional().nullable(),
    thirdPartyContractEnd: z.string().optional().nullable(),
    ...payoutTermsShape,
    // Rent
    baseRentType: z.enum(["HOURLY", "DAILY", "MONTHLY"]).default("DAILY"),
    baseRentAmount: moneyNumber("Base rent amount"),
    defaultRentCycle: z.enum(["HOURLY", "DAILY"]).default("DAILY"),
    // Operational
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
export async function GET(req) {
    try {
        await ensureVehicleDocumentsSchema();
        const session = await getSession();
        if (!session)
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canView = (await verifySessionPermission(session, "Vehicles", "View")) || (await verifySessionPermission(session, "Reports", "View")); // Reports-only roles need this list for report filter dropdowns
        if (!canView) {
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        }

        const { searchParams } = new URL(req.url);
        const page = parseInt(searchParams.get("page") || "0");
        const perPage = Math.min(Math.max(parseInt(searchParams.get("perPage") || "25") || 25, 1), 100);
        const search = (searchParams.get("search") || "").trim();

        const joins = `
            FROM \`vehicles\` v
            LEFT JOIN \`vehicle_types\` vt ON v.typeId = vt.id
            LEFT JOIN \`vehicle_brands\` b ON v.brandId = b.id
            LEFT JOIN \`vehicle_models\` m ON v.modelId = m.id
            LEFT JOIN \`registration_authorities\` ra ON v.registrationAuthorityId = ra.id
        `;
        // Explicit column list, not v.* — this endpoint backs both the full vehicle list table and
        // several dropdown/report consumers (AssignmentForm, ReplaceVehicleModal, ExpenseForm,
        // vehicle-utilization/maintenance report filters) that only ever read these fields, never
        // the wider vehicles table (30 columns incl. 7 thirdParty*/rent/capacity/remarks fields).
        const selectCols = `v.id, v.vehicleCode, v.regNo, v.status, v.ownership, v.registrationExpiry,
            vt.name as vehicleType_name, vt.id as vehicleType_id,
            b.name as brand_name, b.id as brand_id,
            m.name as model_name, m.id as model_id,
            ra.name as registrationAuthority_name, ra.id as registrationAuthority_id`;

        const whereClauses = [];
        const whereParams = [];
        if (search) {
            whereClauses.push("(v.vehicleCode LIKE ? OR v.regNo LIKE ? OR vt.name LIKE ? OR b.name LIKE ? OR m.name LIKE ?)");
            const s = `%${escapeLike(search)}%`;
            whereParams.push(s, s, s, s, s);
        }
        const whereStr = whereClauses.length ? "WHERE " + whereClauses.join(" AND ") : "";

        if (page > 0) {
            const offset = (page - 1) * perPage;
            const [[{ total }]] = await dbTenant(`SELECT COUNT(*) as total ${joins} ${whereStr}`, whereParams);
            const [rows] = await dbTenant(
                `SELECT ${selectCols} ${joins} ${whereStr} ORDER BY v.createdAt DESC, v.id DESC LIMIT ${perPage} OFFSET ${offset}`,
                whereParams
            );
            const data = (rows || []).map(v => {
                const isExpired = v.registrationExpiry && new Date(v.registrationExpiry) < new Date();
                return {
                    ...v,
                    status: isExpired ? "EXPIRED_REGISTRATION" : v.status,
                    originalStatus: v.status,
                    vehicleType: { id: v.vehicleType_id, name: v.vehicleType_name },
                    brand: { id: v.brand_id, name: v.brand_name },
                    model: { id: v.model_id, name: v.model_name },
                    registrationAuthority: { id: v.registrationAuthority_id, name: v.registrationAuthority_name },
                    documents: [],
                };
            });
            return NextResponse.json({ data, total: Number(total), page, perPage });
        }

        const [vehicles] = await dbTenant(`SELECT ${selectCols} ${joins} ORDER BY v.createdAt DESC, v.id DESC`);

        const vehicleIds = (vehicles || []).map((v) => v.id);
        const docsByVehicle = {};
        if (vehicleIds.length > 0) {
            const placeholders = vehicleIds.map(() => "?").join(",");
            const [allDocs] = await dbTenant(`
                SELECT vd.*, dt.name as documentTypeName
                FROM \`vehicle_documents\` vd
                LEFT JOIN \`document_types\` dt ON dt.id = vd.documentTypeId
                WHERE vd.vehicleId IN (${placeholders})
            `, vehicleIds);
            for (const doc of allDocs) {
                if (!docsByVehicle[doc.vehicleId]) docsByVehicle[doc.vehicleId] = [];
                docsByVehicle[doc.vehicleId].push(doc);
            }
        }

        const enriched = (vehicles || []).map((v) => {
            const isExpired = v.registrationExpiry && new Date(v.registrationExpiry) < new Date();
            return {
                ...v,
                status: isExpired ? "EXPIRED_REGISTRATION" : v.status,
                originalStatus: v.status,
                vehicleType: { id: v.vehicleType_id, name: v.vehicleType_name },
                brand: { id: v.brand_id, name: v.brand_name },
                model: { id: v.model_id, name: v.model_name },
                registrationAuthority: { id: v.registrationAuthority_id, name: v.registrationAuthority_name },
                documents: docsByVehicle[v.id] || [],
            };
        });

        return NextResponse.json(enriched);
    }
    catch (error) {
        console.error("Error fetching vehicles:", error);
        return NextResponse.json({ message: "Error fetching vehicles" }, { status: 500 });
    }
}

async function generateVehicleCode(tx, prefixRuleId) {
    const { code } = await reserveSequentialCode(tx, {
        tableName: "vehicle_code_rules",
        recordId: prefixRuleId || undefined,
        createSql: prefixRuleId ? null : "INSERT INTO `vehicle_code_rules` (prefix, startingNumber, padding, updatedAt) VALUES (?, ?, ?, NOW())",
        createParams: ["VEH", 1001, 4],
        separator: "-",
        entityTableName: "vehicles",
        entityCodeField: "vehicleCode",
    });
    return code;
}

export async function POST(req) {
    try {
        await ensureVehicleDocumentsSchema();
        const session = await getSession();
        if (!session)
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        // Creating needs "Add" (what the New page gates on) or "Edit" (the original requirement, kept).
        const canEdit = ((await verifySessionPermission(session, "Vehicles", "Add")) || (await verifySessionPermission(session, "Vehicles", "Edit")));
        if (!canEdit) {
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        }
        

        const body = await req.json();
        const data = vehicleSchema.parse(body);
        await ensureVehiclePayoutColumns();
        await applyOwnerSnapshot(data);

        // Duplicate regNo check
        if (data.regNo) {
            // Compared on a normalised key (case, spaces, Arabic digits) - "DXB A 123" == "dxb a123"; stored value untouched.
            const [plateRows] = await dbTenant("SELECT id, vehicleCode, regNo FROM `vehicles` WHERE `regNo` IS NOT NULL AND `regNo` != ''");
            const dup = findDuplicateByKey(plateRows, "regNo", data.regNo);
            const existingRows = dup ? [dup] : [];
            if (existingRows.length > 0) {
                return NextResponse.json({ message: `A vehicle with registration number "${data.regNo}" already exists (${existingRows[0].vehicleCode}).` }, { status: 409 });
            }
        }

        const { withTenantTransaction } = await import("@/app/lib/db");
        const vehicleId = await withTenantTransaction(async (tx) => {
            const vehicleCode = await generateVehicleCode(tx, data.prefixRuleId);
            const nullable = (value) => value ?? null;

            const [result] = await tx.execute(`
                INSERT INTO \`vehicles\` 
                (vehicleCode, typeId, brandId, modelId, manufacturingYear, regNo, registrationDate, registrationExpiry, registrationAuthorityId, countryOfRegistration, status, ownership, thirdPartyOwnerName, thirdPartyOwnerCompany, thirdPartyContact, thirdPartyEmail, thirdPartyAgreementName, thirdPartyContractStart, thirdPartyContractEnd, supplierId, payoutMethod, payoutRateType, payoutRate, payoutPercentage, payoutMonthlyAmount, baseRentType, baseRentAmount, defaultRentCycle, fuelType, capacity, remarks, createdAt, updatedAt)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
            `, [
                vehicleCode, data.typeId, nullable(data.brandId), nullable(data.modelId), data.manufacturingYear, nullable(data.regNo),
                data.registrationDate ? new Date(data.registrationDate) : null,
                data.registrationExpiry ? new Date(data.registrationExpiry) : null,
                nullable(data.registrationAuthorityId), data.countryOfRegistration, data.status, data.ownership,
                nullable(data.thirdPartyOwnerName), nullable(data.thirdPartyOwnerCompany), nullable(data.thirdPartyContact), nullable(data.thirdPartyEmail),
                nullable(data.thirdPartyAgreementName),
                data.thirdPartyContractStart ? new Date(data.thirdPartyContractStart) : null,
                data.thirdPartyContractEnd ? new Date(data.thirdPartyContractEnd) : null,
                ...payoutTermsValues(data),
                data.baseRentType, data.baseRentAmount, data.defaultRentCycle, nullable(data.fuelType), nullable(data.capacity), nullable(data.remarks)
            ]);

            const newId = result.insertId;

            if (data.documents?.length > 0) {
                for (const d of data.documents) {
                    await tx.execute(
                        "INSERT INTO `vehicle_documents` (documentTypeId, name, url, expiryDate, vehicleId, createdAt) VALUES (?, ?, ?, ?, ?, NOW())",
                        [d.documentTypeId, d.name || null, d.url, d.expiryDate ? new Date(d.expiryDate) : null, newId]
                    );
                }
            }
            return newId;
        });

        await logActivity("VEHICLE", vehicleId, "CREATE", `Created vehicle ID: ${vehicleId}`);
        revalidatePath("/vehicles");
        return NextResponse.json({ id: vehicleId, success: true });
    }
    catch (error) {
        if (error?.code === "ER_DUP_ENTRY" || error?.errno === 1062) {
            // Database-level unique index (db_scripts/check-duplicate-integrity.js --apply-unique) caught a racing duplicate.
            return NextResponse.json({ message: "A vehicle with this registration number (or code) already exists." }, { status: 409 });
        }
        console.error("POST vehicle error:", error);
        if (error instanceof z.ZodError) {
            return NextResponse.json(zodErrorBody(error, "Validation failed"), { status: 400 });
        }
        if (error?.message?.includes("Sequential code settings not found")) {
            return NextResponse.json(
                { message: "The selected vehicle ID prefix no longer exists. Please reload and select a prefix again." },
                { status: 400 }
            );
        }
        return NextResponse.json({ message: "Error creating vehicle" }, { status: 500 });
    }
}
