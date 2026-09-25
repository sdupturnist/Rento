import { dbTenant } from "@/app/lib/db";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { ensureProjectColumns } from "@/app/lib/project-schema";
import { key, loadExistingSet, loadNameMap } from "../lookups";

export const projects = {
    key: "projects",
    label: "Projects",
    module: "Projects",
    createAction: "Edit", // mirrors POST /api/projects
    filePrefix: "projects",
    activityType: "PROJECT",
    revalidate: ["/projects"],
    async prepare(request) { await ensureProjectColumns(request); },
    exportLeadColumns: [{ key: "code", header: "Code", type: "text", exportOnly: true }],
    columns: [
        { key: "name", header: "Project Name", type: "text", required: true, maxLength: 191, help: "Unique per customer" },
        { key: "customer", header: "Customer", type: "lookup", required: true, help: "Company name or customer code of an existing customer" },
        { key: "description", header: "Description", type: "text" },
        { key: "location", header: "Location", type: "text", maxLength: 191 },
        { key: "billingCycle", header: "Billing Cycle", type: "enum", required: true, values: ["HOURLY", "DAILY"] },
        { key: "lpoNumber", header: "LPO Number", type: "text", maxLength: 100 },
        { key: "fullDayHours", header: "Full Day Hours", type: "number", min: 0, max: 24, help: "Blank uses the default" },
        { key: "overtimeStartsAfter", header: "Overtime Starts After", type: "number", min: 0, max: 24, help: "Hours; blank uses the default" },
        { key: "status", header: "Status", type: "text", exportOnly: true },
    ],
    notes: ["New projects are created as ACTIVE. LPO attachments can't be imported — add them on the project's page afterwards."],
    async loadContext() {
        return {
            byName: await loadNameMap("SELECT id, companyName AS name FROM `customers` ORDER BY companyName"),
            byCode: await loadNameMap("SELECT id, customerCode AS name FROM `customers` WHERE customerCode IS NOT NULL ORDER BY customerCode"),
        };
    },
    validValues(ctx) {
        return [{ title: "Customer — allowed values (company name)", values: ctx.byName.names }];
    },
    sampleRows(ctx) {
        return [
            {
                name: "Sample Road Works Phase 1", customer: ctx.byName.names[0] || "", description: "Lane closure and diversion works",
                location: "Sheikh Zayed Road, Dubai", billingCycle: "DAILY", lpoNumber: "LPO-SAMPLE-001", fullDayHours: 10, overtimeStartsAfter: 10,
            },
            { name: "Sample Night Shift Project", customer: ctx.byName.names[0] || "", description: "", location: "", billingCycle: "HOURLY" },
        ];
    },
    resolve(d, ctx, errors) {
        const id = ctx.byName.map.get(key(d.customer)) ?? ctx.byCode.map.get(key(d.customer));
        if (id === undefined) {
            errors.push({ column: "Customer", message: `Customer "${d.customer}" was not found — import customers first, or use a name/code listed on the Instructions sheet` });
            d.customerId = null;
        } else {
            d.customerId = id;
        }
    },
    uniqueKeys: [{
        column: "Project Name", label: "Project for this customer",
        get: (d) => (d.customerId ? `${d.customerId}|${d.name}` : null),
        existing: () => loadExistingSet("SELECT CONCAT(customerId, '|', name) AS v FROM `projects`"),
    }],
    async exportRows() {
        const [rows] = await dbTenant(
            `SELECT p.*, c.companyName AS customer_name FROM \`projects\` p
             LEFT JOIN \`customers\` c ON c.id = p.customerId ORDER BY p.createdAt, p.id`
        );
        return rows.map((p) => ({
            code: p.projectCode, name: p.name, customer: p.customer_name, description: p.description, location: p.location,
            billingCycle: p.billingCycle, lpoNumber: p.lpoNumber, fullDayHours: p.fullDayHours,
            overtimeStartsAfter: p.overtimeStartsAfter, status: p.status,
        }));
    },
    async insert(tx, d) {
        const { code } = await reserveSequentialCode(tx, {
            tableName: "project_code_rules",
            createSql: "INSERT INTO `project_code_rules` (prefix, startingNumber, padding, defaultBilling, updatedAt) VALUES (?, ?, ?, ?, NOW())",
            createParams: ["PRJ", 1001, 4, "DAILY"],
            separator: "-",
            entityTableName: "projects",
            entityCodeField: "projectCode",
        });
        const [result] = await tx.execute(
            `INSERT INTO \`projects\` (projectCode, name, description, location, billingCycle, customerId, status, lpoNumber, lpoAttachmentPath, lpoAttachmentName, fullDayHours, overtimeStartsAfter, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, NULL, NULL, ?, ?, NOW(), NOW())`,
            [code, d.name, d.description || null, d.location || null, d.billingCycle, d.customerId,
             d.lpoNumber || null, d.fullDayHours ?? null, d.overtimeStartsAfter ?? null]
        );
        return { id: result.insertId, description: `Project created: ${d.name}` };
    },
};
