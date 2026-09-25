import { dbTenant } from "@/app/lib/db";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { key, loadExistingSet } from "../lookups";

/** "MAT-1001:5; LAB-1001:2" (also accepts newlines) -> [{ code, quantity, error? }] */
function parseRequirements(text) {
    return String(text)
        .split(/[;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((part) => {
            const m = part.match(/^(.+?)\s*[:=]\s*([0-9]*\.?[0-9]+)$/);
            return m ? { code: m[1].trim(), quantity: Number(m[2]) } : { error: `"${part}" is not in CODE:quantity form` };
        });
}

export const detourServices = {
    key: "detour-services",
    label: "Detour Services",
    module: "Detour Services",
    createAction: "Add",
    filePrefix: "detour-services",
    activityType: "DETOUR_TEMPLATE",
    revalidate: ["/detour-services"],
    exportLeadColumns: [{ key: "code", header: "Code", type: "text", exportOnly: true }],
    columns: [
        { key: "name", header: "Name", type: "text", required: true, maxLength: 255 },
        { key: "vehicleCount", header: "Vehicle Count", type: "int", min: 0, default: 0 },
        { key: "operatorCount", header: "Operator Count", type: "int", min: 0, default: 0 },
        { key: "bundleCostEnabled", header: "Bundle Cost Enabled", type: "bool", default: false, help: "Yes to bill the whole template at one daily price" },
        { key: "bundleCostPerDay", header: "Bundle Cost Per Day", type: "number", min: 0, default: 0 },
        { key: "status", header: "Status", type: "enum", values: ["ACTIVE", "INACTIVE"], default: "ACTIVE" },
        { key: "remarks", header: "Remarks", type: "text" },
        { key: "requirements", header: "Requirements", type: "text", help: "Materials/labour needed, as CODE:quantity separated by ; — e.g. MAT-1001:20; LAB-1001:2" },
    ],
    notes: ["Requirements use the Code of an existing material or labour type (see the lists below)."],
    async loadContext() {
        const [mats] = await dbTenant("SELECT id, materialCode AS code, name FROM `materials` ORDER BY materialCode");
        const [labs] = await dbTenant("SELECT id, labourCode AS code, labourType AS name FROM `labours` ORDER BY labourCode");
        const byCode = new Map();
        for (const m of mats || []) byCode.set(key(m.code), { type: "MATERIAL", id: m.id });
        for (const l of labs || []) if (!byCode.has(key(l.code))) byCode.set(key(l.code), { type: "LABOUR", id: l.id });
        return { mats: mats || [], labs: labs || [], byCode };
    },
    validValues(ctx) {
        return [
            { title: "Requirements — material codes", values: ctx.mats.map((m) => `${m.code} (${m.name})`) },
            { title: "Requirements — labour codes", values: ctx.labs.map((l) => `${l.code} (${l.name})`) },
        ];
    },
    sampleRows(ctx) {
        const reqs = [ctx.mats[0] && `${ctx.mats[0].code}:20`, ctx.labs[0] && `${ctx.labs[0].code}:2`].filter(Boolean).join("; ");
        return [
            { name: "Sample Lane Closure Package", vehicleCount: 2, operatorCount: 2, bundleCostEnabled: true, bundleCostPerDay: 1500, status: "ACTIVE", remarks: "Standard closure set", requirements: reqs },
            { name: "Sample Basic Diversion", vehicleCount: 1, operatorCount: 1, bundleCostEnabled: false, bundleCostPerDay: 0, status: "ACTIVE", remarks: "", requirements: "" },
        ];
    },
    resolve(d, ctx, errors) {
        d.requirementRows = [];
        if (!d.requirements) return;
        const seen = new Set();
        for (const p of parseRequirements(d.requirements)) {
            if (p.error) { errors.push({ column: "Requirements", message: p.error }); continue; }
            const hit = ctx.byCode.get(key(p.code));
            if (!hit) { errors.push({ column: "Requirements", message: `Requirement code "${p.code}" is not an existing material or labour code` }); continue; }
            if (p.quantity < 0.01) { errors.push({ column: "Requirements", message: `Quantity for "${p.code}" must be at least 0.01` }); continue; }
            if (seen.has(key(p.code))) { errors.push({ column: "Requirements", message: `Requirement code "${p.code}" is listed twice` }); continue; }
            seen.add(key(p.code));
            d.requirementRows.push({ resourceType: hit.type, resourceId: hit.id, quantity: p.quantity });
        }
    },
    uniqueKeys: [{
        column: "Name", label: "Detour template",
        get: (d) => d.name,
        existing: () => loadExistingSet("SELECT name AS v FROM `detour_service_templates`"),
    }],
    async exportRows() {
        const [rows] = await dbTenant("SELECT * FROM `detour_service_templates` ORDER BY createdAt, id");
        const [reqs] = await dbTenant(
            `SELECT dtr.templateId, dtr.quantity,
                    CASE dtr.resourceType
                        WHEN 'MATERIAL' THEN (SELECT materialCode FROM \`materials\` WHERE id = dtr.resourceId)
                        WHEN 'LABOUR' THEN (SELECT labourCode FROM \`labours\` WHERE id = dtr.resourceId)
                    END AS code
             FROM \`detour_template_requirements\` dtr ORDER BY dtr.id`
        );
        const byTemplate = new Map();
        for (const r of reqs || []) {
            if (!r.code) continue;
            if (!byTemplate.has(r.templateId)) byTemplate.set(r.templateId, []);
            byTemplate.get(r.templateId).push(`${r.code}:${Number(r.quantity)}`);
        }
        return rows.map((t) => ({
            code: t.templateCode, name: t.name, vehicleCount: t.vehicleCount, operatorCount: t.operatorCount,
            bundleCostEnabled: !!t.bundleCostEnabled, bundleCostPerDay: t.bundleCostPerDay, status: t.status,
            remarks: t.remarks, requirements: (byTemplate.get(t.id) || []).join("; "),
        }));
    },
    async insert(tx, d) {
        const { code } = await reserveSequentialCode(tx, {
            tableName: "detour_settings",
            createSql: "INSERT INTO `detour_settings` (codePrefix, startingNumber, numberPadding, defaultBundleBilling, updatedAt) VALUES (?, ?, ?, ?, NOW())",
            createParams: ["DET", 1001, 4, 0],
            prefixField: "codePrefix",
            numberField: "startingNumber",
            paddingField: "numberPadding",
            separator: "-",
            entityTableName: "detour_service_templates",
            entityCodeField: "templateCode",
        });
        const [result] = await tx.execute(
            `INSERT INTO \`detour_service_templates\`
             (templateCode, name, vehicleCount, operatorCount, bundleCostEnabled, bundleCostPerDay, status, remarks, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
            [code, d.name, d.vehicleCount, d.operatorCount, d.bundleCostEnabled ? 1 : 0, d.bundleCostPerDay, d.status, d.remarks ?? null]
        );
        const id = result.insertId;
        for (const r of d.requirementRows) {
            await tx.execute(
                "INSERT INTO `detour_template_requirements` (templateId, resourceType, resourceId, quantity) VALUES (?, ?, ?, ?)",
                [id, r.resourceType, r.resourceId, r.quantity]
            );
        }
        return { id, description: `Created detour template: ${d.name}` };
    },
};
