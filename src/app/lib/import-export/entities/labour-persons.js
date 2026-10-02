import { dbTenant } from "@/app/lib/db";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { getLabourSettingsStrict } from "@/app/lib/labour-mode";
import { dateOut, isEmail, loadExistingSet, loadNameMap, resolveName } from "../lookups";

// Person-mode labour: one row per named labourer (operator-style, hourly).
export const labourPersons = {
    key: "labour-persons",
    label: "Labourers",
    module: "Labours",
    createAction: "Add",
    filePrefix: "labourers",
    activityType: "LABOUR",
    revalidate: ["/labours"],
    exportLeadColumns: [{ key: "code", header: "Code", type: "text", exportOnly: true }],
    columns: [
        { key: "name", header: "Full Name", type: "text", required: true, maxLength: 255 },
        { key: "nationality", header: "Nationality", type: "lookup", help: "Optional. Must match a configured nationality" },
        { key: "phoneCountryCode", header: "Phone Country Code", type: "text", maxLength: 10, default: "+971", help: "e.g. +971" },
        { key: "phoneNumber", header: "Phone Number", type: "text", required: true, maxLength: 50 },
        { key: "email", header: "Email", type: "text", maxLength: 191 },
        { key: "address", header: "Address", type: "text", maxLength: 191 },
        { key: "status", header: "Status", type: "enum", values: ["ACTIVE", "INACTIVE", "DISABLED", "BLOCKED", "ON_LEAVE"], default: "ACTIVE" },
        { key: "hourlyRate", header: "Hourly Rate", type: "number", required: true, min: 0.01, help: "Must be greater than 0" },
    ],
    notes: ["Documents (Emirates ID, visa etc.) can't be imported — attach them on the labourer's page afterwards."],
    // Imports follow the CURRENT labour mode and never change it.
    async importBlockedReason() {
        const { labourMode } = await getLabourSettingsStrict();
        return labourMode === "PERSON"
            ? null
            : "Labourers (Person mode) can only be imported while Labour Mode is set to Person. The current mode is Quantity, so nothing was imported. Change it under Settings > Labour, or import labour types instead.";
    },
    async loadContext() {
        return {
            nationalities: await loadNameMap("SELECT id, name FROM `nationalities` ORDER BY name"),
        };
    },
    validValues(ctx) {
        return [{ title: "Nationality — allowed values", values: ctx.nationalities.names }];
    },
    sampleRows(ctx) {
        return [
            {
                name: "Sample Labourer One", nationality: ctx.nationalities.names[0] || "", phoneCountryCode: "+971", phoneNumber: "501234567",
                email: "labourer.one@example.com", address: "Dubai, UAE", status: "ACTIVE", hourlyRate: 12,
            },
            {
                name: "Sample Labourer Two", nationality: "", phoneCountryCode: "+971", phoneNumber: "552345678",
                email: "", address: "", status: "ACTIVE", hourlyRate: 10,
            },
        ];
    },
    resolve(d, ctx, errors) {
        d.nationalityId = resolveName(ctx.nationalities, d.nationality, "Nationality", errors);
        if (d.email && !isEmail(d.email)) errors.push({ column: "Email", message: `Email "${d.email}" is not a valid email address` });
    },
    uniqueKeys: [
        {
            // Same rule as the labourer form: an active person with the same name + phone is a duplicate.
            column: "Full Name", label: "Labourer (name + phone)",
            get: (d) => (d.name && d.phoneNumber ? `${String(d.name).trim()} | ${String(d.phoneNumber).trim()}` : null),
            existing: () => loadExistingSet(
                "SELECT CONCAT(TRIM(labourType), ' | ', TRIM(phoneNumber)) AS v FROM `labours` WHERE labourMode = 'PERSON' AND status NOT IN ('INACTIVE', 'DISABLED') AND phoneNumber IS NOT NULL"
            ),
        },
        {
            column: "Email", label: "Email",
            get: (d) => d.email,
            existing: () => loadExistingSet("SELECT email AS v FROM `labours` WHERE email IS NOT NULL"),
        },
    ],
    async exportRows() {
        const [rows] = await dbTenant(
            `SELECT l.*, n.name AS nationality_name
             FROM \`labours\` l
             LEFT JOIN \`nationalities\` n ON n.id = l.nationalityId
             WHERE l.labourMode = 'PERSON'
             ORDER BY l.createdAt, l.id`
        );
        return rows.map((l) => ({
            code: l.labourCode, name: l.labourType, nationality: l.nationality_name, phoneCountryCode: l.phoneCountryCode,
            phoneNumber: l.phoneNumber, email: l.email, address: l.address, status: l.status, hourlyRate: l.hourlyRate,
        }));
    },
    async insert(tx, d) {
        const { code } = await reserveSequentialCode(tx, {
            tableName: "entity_code_settings",
            // Never writes labourMode: an import must not create/flip the global labour settings.
            createSql: "INSERT INTO `entity_code_settings` (entityType, codePrefix, startingNumber, numberPadding) VALUES (?, ?, ?, ?)",
            createParams: ["LABOUR", "LAB", 1001, 4],
            whereKey: "entityType",
            whereValue: "LABOUR",
            prefixField: "codePrefix",
            numberField: "startingNumber",
            paddingField: "numberPadding",
            separator: "-",
            entityTableName: "labours",
            entityCodeField: "labourCode",
        });
        const [result] = await tx.execute(
            `INSERT INTO \`labours\` (labourCode, labourType, labourMode, totalQuantity, costPerDay, status, remarks,
             nationalityId, phoneNumber, phoneCountryCode, email, address, baseRateType, hourlyRate, createdAt, updatedAt)
             VALUES (?, ?, 'PERSON', 1, 0, ?, NULL, ?, ?, ?, ?, ?, 'HOURLY', ?, NOW(), NOW())`,
            [
                code, d.name, d.status, d.nationalityId || null, d.phoneNumber || null,
                d.phoneCountryCode || "+971", d.email || null, d.address || null, d.hourlyRate,
            ]
        );
        return { id: result.insertId, description: `Created labourer: ${d.name}` };
    },
};
