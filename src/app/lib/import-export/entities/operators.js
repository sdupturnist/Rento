import { dbTenant } from "@/app/lib/db";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { dateOut, isEmail, loadExistingSet, loadNameMap, resolveName } from "../lookups";

export const operators = {
    key: "operators",
    label: "Operators",
    module: "Operators",
    createAction: "Edit", // mirrors POST /api/operators
    filePrefix: "operators",
    activityType: "OPERATOR",
    revalidate: ["/operators"],
    exportLeadColumns: [{ key: "code", header: "Code", type: "text", exportOnly: true }],
    columns: [
        { key: "name", header: "Name", type: "text", required: true, maxLength: 191 },
        { key: "nationality", header: "Nationality", type: "lookup", help: "Optional. Must match a configured nationality" },
        { key: "phoneCountryCode", header: "Phone Country Code", type: "text", maxLength: 10, default: "+971", help: "e.g. +971" },
        { key: "phoneNumber", header: "Phone Number", type: "text", maxLength: 191 },
        { key: "email", header: "Email", type: "text", maxLength: 191 },
        { key: "address", header: "Address", type: "text", maxLength: 191 },
        { key: "experienceYears", header: "Experience Years", type: "int", min: 0, max: 80 },
        { key: "licenseType", header: "License Type", type: "lookup", required: true, help: "Must match a configured license type" },
        { key: "licenseNumber", header: "License Number", type: "text", maxLength: 191 },
        { key: "licenseIssueDate", header: "License Issue Date", type: "date" },
        { key: "licenseExpiry", header: "License Expiry", type: "date" },
        { key: "status", header: "Status", type: "enum", values: ["ACTIVE", "INACTIVE", "DISABLED", "BLOCKED", "ON_LEAVE"], default: "ACTIVE" },
        { key: "hourlyRate", header: "Hourly Rate", type: "number", required: true, min: 0 },
    ],
    notes: ["Documents (licence scans etc.) can't be imported — attach them on the operator's page afterwards."],
    async loadContext() {
        return {
            nationalities: await loadNameMap("SELECT id, name FROM `nationalities` ORDER BY name"),
            licenseTypes: await loadNameMap("SELECT id, name FROM `license_types` ORDER BY name"),
        };
    },
    validValues(ctx) {
        return [
            { title: "Nationality — allowed values", values: ctx.nationalities.names },
            { title: "License Type — allowed values", values: ctx.licenseTypes.names },
        ];
    },
    sampleRows(ctx) {
        return [
            {
                name: "Ahmed Khan", nationality: ctx.nationalities.names[0] || "", phoneCountryCode: "+971", phoneNumber: "501234567",
                email: "ahmed.khan@example.com", address: "Dubai, UAE", experienceYears: 8,
                licenseType: ctx.licenseTypes.names[0] || "", licenseNumber: "DL-SAMPLE-1001",
                licenseIssueDate: "2022-01-15", licenseExpiry: "2032-01-14", status: "ACTIVE", hourlyRate: 25,
            },
            {
                name: "Ravi Kumar", nationality: "", phoneCountryCode: "+971", phoneNumber: "552345678",
                email: "", address: "", experienceYears: 3,
                licenseType: ctx.licenseTypes.names[0] || "", licenseNumber: "DL-SAMPLE-1002",
                licenseIssueDate: "", licenseExpiry: "2030-06-30", status: "ACTIVE", hourlyRate: 18,
            },
        ];
    },
    resolve(d, ctx, errors) {
        d.nationalityId = resolveName(ctx.nationalities, d.nationality, "Nationality", errors);
        d.licenseTypeId = resolveName(ctx.licenseTypes, d.licenseType, "License Type", errors);
        if (d.email && !isEmail(d.email)) errors.push({ column: "Email", message: `Email "${d.email}" is not a valid email address` });
    },
    uniqueKeys: [
        {
            column: "License Number", label: "License number",
            get: (d) => d.licenseNumber,
            existing: () => loadExistingSet("SELECT licenseNumber AS v FROM `operators` WHERE licenseNumber IS NOT NULL"),
        },
        {
            column: "Email", label: "Email",
            get: (d) => d.email,
            existing: () => loadExistingSet("SELECT email AS v FROM `operators` WHERE email IS NOT NULL"),
        },
    ],
    async exportRows() {
        const [rows] = await dbTenant(
            `SELECT o.*, n.name AS nationality_name, lt.name AS licenseType_name
             FROM \`operators\` o
             LEFT JOIN \`nationalities\` n ON n.id = o.nationalityId
             LEFT JOIN \`license_types\` lt ON lt.id = o.licenseTypeId
             ORDER BY o.createdAt, o.id`
        );
        return rows.map((o) => ({
            code: o.operatorCode, name: o.name, nationality: o.nationality_name, phoneCountryCode: o.phoneCountryCode,
            phoneNumber: o.phoneNumber, email: o.email, address: o.address, experienceYears: o.experienceYears,
            licenseType: o.licenseType_name, licenseNumber: o.licenseNumber,
            licenseIssueDate: dateOut(o.licenseIssueDate), licenseExpiry: dateOut(o.licenseExpiry),
            status: o.status, hourlyRate: o.hourlyRate,
        }));
    },
    async insert(tx, d) {
        const { code } = await reserveSequentialCode(tx, {
            tableName: "operator_code_rules",
            createSql: "INSERT INTO `operator_code_rules` (prefix, startingNumber, padding, updatedAt) VALUES (?, ?, ?, NOW())",
            createParams: ["OPR", 1, 4],
            separator: "-",
            entityTableName: "operators",
            entityCodeField: "operatorCode",
        });
        const [result] = await tx.execute(
            `INSERT INTO \`operators\` (operatorCode, name, nationalityId, phoneNumber, phoneCountryCode, email, address,
             experienceYears, licenseTypeId, licenseNumber, licenseIssueDate, licenseExpiry,
             status, baseRateType, hourlyRate, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
            [
                code, d.name, d.nationalityId || null, d.phoneNumber || null,
                d.phoneCountryCode || "+971", d.email || null, d.address || null, d.experienceYears || null,
                d.licenseTypeId, d.licenseNumber || null,
                d.licenseIssueDate ? new Date(d.licenseIssueDate) : null,
                d.licenseExpiry ? new Date(d.licenseExpiry) : null,
                d.status, "HOURLY", d.hourlyRate,
            ]
        );
        return { id: result.insertId, description: `Created operator: ${d.name}` };
    },
};
