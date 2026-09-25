import { dbTenant } from "@/app/lib/db";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { ensureVehicleDocumentsSchema } from "@/app/lib/vehicle-documents-schema";
import { dateOut, isEmail, key, loadExistingSet, loadNameMap, resolveName } from "../lookups";

const currentYear = new Date().getFullYear();

export const vehicles = {
    key: "vehicles",
    label: "Vehicles",
    module: "Vehicles",
    createAction: "Edit", // mirrors POST /api/vehicles
    filePrefix: "vehicles",
    activityType: "VEHICLE",
    revalidate: ["/vehicles"],
    async prepare() { await ensureVehicleDocumentsSchema(); },
    exportLeadColumns: [{ key: "code", header: "Code", type: "text", exportOnly: true }],
    columns: [
        { key: "codePrefix", header: "Code Prefix", type: "lookup", help: "Vehicle ID prefix (e.g. HGS -> HGS-1001). Required when more than one prefix is configured — see the list below" },
        { key: "vehicleType", header: "Vehicle Type", type: "lookup", required: true },
        { key: "brand", header: "Brand", type: "lookup" },
        { key: "model", header: "Model", type: "lookup", help: "Must belong to the Brand" },
        { key: "manufacturingYear", header: "Manufacturing Year", type: "int", required: true, min: 1900, max: currentYear + 1 },
        { key: "regNo", header: "Registration No", type: "text", maxLength: 191, help: "Must be unique" },
        { key: "registrationDate", header: "Registration Date", type: "date" },
        { key: "registrationExpiry", header: "Registration Expiry", type: "date" },
        { key: "registrationAuthority", header: "Registration Authority", type: "lookup" },
        { key: "countryOfRegistration", header: "Country Of Registration", type: "text", maxLength: 191, default: "UAE" },
        { key: "status", header: "Status", type: "enum", values: ["ACTIVE", "UNDER_MAINTENANCE", "INACTIVE"], default: "ACTIVE" },
        { key: "ownership", header: "Ownership", type: "enum", values: ["OWN", "THIRD_PARTY"], default: "OWN" },
        { key: "thirdPartyOwnerName", header: "Third Party Owner Name", type: "text", maxLength: 191, help: "Only for THIRD_PARTY vehicles" },
        { key: "thirdPartyOwnerCompany", header: "Third Party Owner Company", type: "text", maxLength: 191 },
        { key: "thirdPartyContact", header: "Third Party Contact", type: "text", maxLength: 191 },
        { key: "thirdPartyEmail", header: "Third Party Email", type: "text", maxLength: 191 },
        { key: "thirdPartyAgreementName", header: "Third Party Agreement Name", type: "text", maxLength: 191 },
        { key: "thirdPartyContractStart", header: "Third Party Contract Start", type: "date" },
        { key: "thirdPartyContractEnd", header: "Third Party Contract End", type: "date" },
        { key: "baseRentType", header: "Base Rent Type", type: "enum", values: ["HOURLY", "DAILY", "MONTHLY"], default: "DAILY" },
        { key: "baseRentAmount", header: "Base Rent Amount", type: "number", required: true, min: 0 },
        { key: "defaultRentCycle", header: "Default Rent Cycle", type: "enum", values: ["HOURLY", "DAILY"], default: "DAILY" },
        { key: "fuelType", header: "Fuel Type", type: "text", maxLength: 191 },
        { key: "capacity", header: "Capacity", type: "number" },
        { key: "remarks", header: "Remarks", type: "text" },
    ],
    notes: ["Documents (registration copy etc.) can't be imported — attach them on the vehicle's page afterwards."],
    async loadContext() {
        const [modelRows] = await dbTenant(
            `SELECT m.id, m.name, m.brandId, b.name AS brandName
             FROM \`vehicle_models\` m LEFT JOIN \`vehicle_brands\` b ON b.id = m.brandId ORDER BY b.name, m.name`
        );
        const [ruleRows] = await dbTenant("SELECT id, prefix FROM `vehicle_code_rules` ORDER BY id");
        return {
            types: await loadNameMap("SELECT id, name FROM `vehicle_types` ORDER BY name"),
            brands: await loadNameMap("SELECT id, name FROM `vehicle_brands` ORDER BY name"),
            authorities: await loadNameMap("SELECT id, name FROM `registration_authorities` ORDER BY name"),
            models: modelRows || [],
            rules: { list: ruleRows || [], map: new Map((ruleRows || []).map((r) => [key(r.prefix), r.id])) },
        };
    },
    validValues(ctx) {
        return [
            { title: "Vehicle Type — allowed values", values: ctx.types.names },
            { title: "Brand — allowed values", values: ctx.brands.names },
            { title: "Model — allowed values (Brand: Model)", values: ctx.models.map((m) => `${m.brandName}: ${m.name}`) },
            { title: "Registration Authority — allowed values", values: ctx.authorities.names },
            { title: "Code Prefix — allowed values", values: ctx.rules.list.map((r) => r.prefix) },
        ];
    },
    sampleRows(ctx) {
        const m = ctx.models[0];
        return [
            {
                codePrefix: ctx.rules.list[0]?.prefix || "", vehicleType: ctx.types.names[0] || "", brand: m?.brandName || "", model: m?.name || "",
                manufacturingYear: 2022, regNo: "SAMPLE-A-12345", registrationDate: "2022-03-01", registrationExpiry: "2027-02-28",
                registrationAuthority: ctx.authorities.names[0] || "", countryOfRegistration: "UAE", status: "ACTIVE", ownership: "OWN",
                baseRentType: "DAILY", baseRentAmount: 450, defaultRentCycle: "DAILY", fuelType: "Diesel", capacity: 10, remarks: "Own fleet vehicle",
            },
            {
                codePrefix: ctx.rules.list[0]?.prefix || "", vehicleType: ctx.types.names[0] || "", brand: "", model: "",
                manufacturingYear: 2020, regNo: "SAMPLE-B-67890", registrationDate: "", registrationExpiry: "2026-12-31",
                registrationAuthority: "", countryOfRegistration: "UAE", status: "ACTIVE", ownership: "THIRD_PARTY",
                thirdPartyOwnerName: "Mohammed Ali", thirdPartyOwnerCompany: "Ali Transport LLC", thirdPartyContact: "+971501112222",
                thirdPartyEmail: "ali@example.com", thirdPartyAgreementName: "Rental agreement 2026",
                thirdPartyContractStart: "2026-01-01", thirdPartyContractEnd: "2026-12-31",
                baseRentType: "MONTHLY", baseRentAmount: 9000, defaultRentCycle: "DAILY", fuelType: "Diesel", capacity: "", remarks: "",
            },
        ];
    },
    resolve(d, ctx, errors) {
        d.typeId = resolveName(ctx.types, d.vehicleType, "Vehicle Type", errors);
        d.registrationAuthorityId = resolveName(ctx.authorities, d.registrationAuthority, "Registration Authority", errors);

        d.brandId = resolveName(ctx.brands, d.brand, "Brand", errors);
        d.modelId = null;
        if (d.model) {
            const matches = ctx.models.filter((m) => key(m.name) === key(d.model) && (!d.brand || m.brandId === d.brandId));
            if (matches.length === 1) {
                d.modelId = matches[0].id;
                if (!d.brand) d.brandId = matches[0].brandId;
            } else if (matches.length === 0) {
                errors.push({ column: "Model", message: `Model "${d.model}" was not found${d.brand ? ` for brand "${d.brand}"` : ""}` });
            } else {
                errors.push({ column: "Model", message: `Model "${d.model}" exists for several brands — fill in Brand too` });
            }
        }

        if (d.codePrefix) {
            const id = ctx.rules.map.get(key(d.codePrefix));
            if (id === undefined) errors.push({ column: "Code Prefix", message: `Code Prefix "${d.codePrefix}" was not found` });
            d.prefixRuleId = id ?? null;
        } else if (ctx.rules.list.length > 1) {
            // Prefixes are chosen per vehicle in the UI; guessing one would mis-code the vehicle.
            errors.push({ column: "Code Prefix", message: `Code Prefix is required (${ctx.rules.list.length} prefixes are configured — see the Instructions sheet)` });
            d.prefixRuleId = null;
        } else {
            d.prefixRuleId = ctx.rules.list[0]?.id ?? null;
        }

        if (d.thirdPartyEmail && !isEmail(d.thirdPartyEmail)) {
            errors.push({ column: "Third Party Email", message: `Third Party Email "${d.thirdPartyEmail}" is not a valid email address` });
        }
        if (d.registrationDate && d.registrationExpiry && d.registrationExpiry < d.registrationDate) {
            errors.push({ column: "Registration Expiry", message: "Registration Expiry is before Registration Date" });
        }
        if (d.thirdPartyContractStart && d.thirdPartyContractEnd && d.thirdPartyContractEnd < d.thirdPartyContractStart) {
            errors.push({ column: "Third Party Contract End", message: "Third Party Contract End is before Contract Start" });
        }
    },
    uniqueKeys: [{
        column: "Registration No", label: "Registration number",
        get: (d) => d.regNo,
        existing: () => loadExistingSet("SELECT regNo AS v FROM `vehicles` WHERE regNo IS NOT NULL"),
    }],
    async exportRows() {
        const [rows] = await dbTenant(
            `SELECT v.*, vt.name AS type_name, b.name AS brand_name, m.name AS model_name, ra.name AS authority_name
             FROM \`vehicles\` v
             LEFT JOIN \`vehicle_types\` vt ON vt.id = v.typeId
             LEFT JOIN \`vehicle_brands\` b ON b.id = v.brandId
             LEFT JOIN \`vehicle_models\` m ON m.id = v.modelId
             LEFT JOIN \`registration_authorities\` ra ON ra.id = v.registrationAuthorityId
             ORDER BY v.createdAt, v.id`
        );
        return rows.map((v) => ({
            code: v.vehicleCode,
            // "HGS-1001" -> "HGS", so an exported file re-imports without hand-editing.
            codePrefix: String(v.vehicleCode || "").replace(/-\d+$/, ""),
            vehicleType: v.type_name, brand: v.brand_name, model: v.model_name,
            manufacturingYear: v.manufacturingYear, regNo: v.regNo,
            registrationDate: dateOut(v.registrationDate), registrationExpiry: dateOut(v.registrationExpiry),
            registrationAuthority: v.authority_name, countryOfRegistration: v.countryOfRegistration,
            // Expiry is derived by the app; the stored enum value isn't a valid import status.
            status: v.status === "EXPIRED_REGISTRATION" ? "ACTIVE" : v.status,
            ownership: v.ownership,
            thirdPartyOwnerName: v.thirdPartyOwnerName, thirdPartyOwnerCompany: v.thirdPartyOwnerCompany,
            thirdPartyContact: v.thirdPartyContact, thirdPartyEmail: v.thirdPartyEmail,
            thirdPartyAgreementName: v.thirdPartyAgreementName,
            thirdPartyContractStart: dateOut(v.thirdPartyContractStart), thirdPartyContractEnd: dateOut(v.thirdPartyContractEnd),
            baseRentType: v.baseRentType, baseRentAmount: v.baseRentAmount,
            // The form only offers HOURLY/DAILY here; a stored MONTHLY isn't a valid import value.
            defaultRentCycle: v.defaultRentCycle === "MONTHLY" ? "DAILY" : v.defaultRentCycle,
            fuelType: v.fuelType, capacity: v.capacity, remarks: v.remarks,
        }));
    },
    async insert(tx, d) {
        const { code } = await reserveSequentialCode(tx, {
            tableName: "vehicle_code_rules",
            recordId: d.prefixRuleId || undefined,
            createSql: d.prefixRuleId ? null : "INSERT INTO `vehicle_code_rules` (prefix, startingNumber, padding, updatedAt) VALUES (?, ?, ?, NOW())",
            createParams: ["VEH", 1001, 4],
            separator: "-",
            entityTableName: "vehicles",
            entityCodeField: "vehicleCode",
        });
        const n = (v) => v ?? null;
        const dt = (v) => (v ? new Date(v) : null);
        const [result] = await tx.execute(
            `INSERT INTO \`vehicles\`
             (vehicleCode, typeId, brandId, modelId, manufacturingYear, regNo, registrationDate, registrationExpiry, registrationAuthorityId, countryOfRegistration, status, ownership, thirdPartyOwnerName, thirdPartyOwnerCompany, thirdPartyContact, thirdPartyEmail, thirdPartyAgreementName, thirdPartyContractStart, thirdPartyContractEnd, baseRentType, baseRentAmount, defaultRentCycle, fuelType, capacity, remarks, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
            [
                code, d.typeId, n(d.brandId), n(d.modelId), d.manufacturingYear, n(d.regNo),
                dt(d.registrationDate), dt(d.registrationExpiry), n(d.registrationAuthorityId), d.countryOfRegistration, d.status, d.ownership,
                n(d.thirdPartyOwnerName), n(d.thirdPartyOwnerCompany), n(d.thirdPartyContact), n(d.thirdPartyEmail),
                n(d.thirdPartyAgreementName), dt(d.thirdPartyContractStart), dt(d.thirdPartyContractEnd),
                d.baseRentType, d.baseRentAmount, d.defaultRentCycle, n(d.fuelType), n(d.capacity), n(d.remarks),
            ]
        );
        return { id: result.insertId, description: `Created vehicle: ${code}` };
    },
};
