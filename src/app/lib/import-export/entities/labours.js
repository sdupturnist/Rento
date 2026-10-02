import { dbTenant } from "@/app/lib/db";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { getLabourSettingsStrict } from "@/app/lib/labour-mode";
import { loadExistingSet } from "../lookups";

export const labours = {
    key: "labours",
    label: "Labours",
    module: "Labours",
    createAction: "Add",
    filePrefix: "labours",
    activityType: "LABOUR",
    revalidate: ["/labours"],
    exportLeadColumns: [{ key: "code", header: "Code", type: "text", exportOnly: true }],
    columns: [
        { key: "labourType", header: "Labour Type", type: "text", required: true, maxLength: 255, help: "e.g. Flagman" },
        { key: "totalQuantity", header: "Total Quantity", type: "number", required: true, min: 0, help: "Headcount available" },
        { key: "costPerDay", header: "Cost Per Day", type: "number", required: true, min: 0, help: "Rate per person per day" },
        { key: "status", header: "Status", type: "enum", values: ["ACTIVE", "INACTIVE"], default: "ACTIVE" },
        { key: "remarks", header: "Remarks", type: "text" },
    ],
    notes: [],
    // Imports follow the CURRENT labour mode and never change it.
    async importBlockedReason() {
        const { labourMode } = await getLabourSettingsStrict();
        return labourMode === "QUANTITY"
            ? null
            : "Labour types (Quantity mode) can only be imported while Labour Mode is set to Quantity. The current mode is Person, so nothing was imported. Change it under Settings > Labour, or import labourers instead.";
    },
    async loadContext() { return {}; },
    validValues() { return []; },
    sampleRows() {
        return [
            { labourType: "Sample Flagman", totalQuantity: 10, costPerDay: 120, status: "ACTIVE", remarks: "Certified traffic flagman" },
            { labourType: "Sample Helper", totalQuantity: 25, costPerDay: 80, status: "ACTIVE", remarks: "" },
        ];
    },
    resolve() {},
    uniqueKeys: [{
        column: "Labour Type", label: "Labour type",
        get: (d) => d.labourType,
        existing: () => loadExistingSet("SELECT labourType AS v FROM `labours` WHERE labourMode = 'QUANTITY'"),
    }],
    async exportRows() {
        const [rows] = await dbTenant("SELECT * FROM `labours` WHERE labourMode = 'QUANTITY' ORDER BY createdAt, id");
        return rows.map((r) => ({
            code: r.labourCode, labourType: r.labourType, totalQuantity: r.totalQuantity, costPerDay: r.costPerDay,
            status: r.status, remarks: r.remarks,
        }));
    },
    async insert(tx, d) {
        const { code } = await reserveSequentialCode(tx, {
            tableName: "entity_code_settings",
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
            `INSERT INTO \`labours\` (labourCode, labourType, labourMode, totalQuantity, costPerDay, status, remarks, createdAt, updatedAt)
             VALUES (?, ?, 'QUANTITY', ?, ?, ?, ?, NOW(), NOW())`,
            [code, d.labourType, d.totalQuantity, d.costPerDay, d.status, d.remarks ?? null]
        );
        return { id: result.insertId, description: `Created labour type: ${d.labourType}` };
    },
};
