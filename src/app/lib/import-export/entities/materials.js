import { dbTenant } from "@/app/lib/db";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { loadExistingSet } from "../lookups";

export const materials = {
    key: "materials",
    label: "Materials",
    module: "Materials",
    createAction: "Add",
    filePrefix: "materials",
    activityType: "MATERIAL",
    revalidate: ["/materials"],
    exportLeadColumns: [{ key: "code", header: "Code", type: "text", exportOnly: true }],
    columns: [
        { key: "name", header: "Name", type: "text", required: true, maxLength: 191, help: "e.g. Traffic Cone" },
        { key: "totalQuantity", header: "Total Quantity", type: "number", required: true, min: 0, help: "Units owned" },
        { key: "costPerDay", header: "Cost Per Day", type: "number", required: true, min: 0, help: "Rate per unit per day" },
        { key: "status", header: "Status", type: "enum", values: ["ACTIVE", "INACTIVE"], default: "ACTIVE" },
        { key: "remarks", header: "Remarks", type: "text" },
    ],
    notes: [],
    async loadContext() { return {}; },
    validValues() { return []; },
    sampleRows() {
        return [
            { name: "Sample Traffic Cone", totalQuantity: 200, costPerDay: 2.5, status: "ACTIVE", remarks: "750mm reflective cones" },
            { name: "Sample Road Barrier", totalQuantity: 50, costPerDay: 15, status: "ACTIVE", remarks: "" },
        ];
    },
    resolve() {},
    uniqueKeys: [{
        column: "Name", label: "Material",
        get: (d) => d.name,
        existing: () => loadExistingSet("SELECT name AS v FROM `materials`"),
    }],
    async exportRows() {
        const [rows] = await dbTenant("SELECT * FROM `materials` ORDER BY createdAt, id");
        return rows.map((r) => ({
            code: r.materialCode, name: r.name, totalQuantity: r.totalQuantity, costPerDay: r.costPerDay,
            status: r.status, remarks: r.remarks,
        }));
    },
    async insert(tx, d) {
        const { code } = await reserveSequentialCode(tx, {
            tableName: "entity_code_settings",
            createSql: "INSERT INTO `entity_code_settings` (entityType, codePrefix, startingNumber, numberPadding) VALUES (?, ?, ?, ?)",
            createParams: ["MATERIAL", "MAT", 1001, 4],
            whereKey: "entityType",
            whereValue: "MATERIAL",
            prefixField: "codePrefix",
            numberField: "startingNumber",
            paddingField: "numberPadding",
            separator: "-",
            entityTableName: "materials",
            entityCodeField: "materialCode",
        });
        const [result] = await tx.execute(
            `INSERT INTO \`materials\` (materialCode, name, totalQuantity, costPerDay, status, remarks, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())`,
            [code, d.name, d.totalQuantity, d.costPerDay, d.status, d.remarks ?? null]
        );
        return { id: result.insertId, description: `Created material: ${d.name}` };
    },
};
