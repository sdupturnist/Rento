import { db } from "@/app/lib/db";

// entityType (upper-cased) -> [table, code column]. Types without a code (users, roles, settings...) are left as-is.
const CODE_SOURCES = {
    VEHICLE: ["vehicles", "vehicleCode"],
    OPERATOR: ["operators", "operatorCode"],
    LABOUR: ["labours", "labourCode"],
    MATERIAL: ["materials", "materialCode"],
    CUSTOMER: ["customers", "customerCode"],
    PROJECT: ["projects", "projectCode"],
    ASSIGNMENT: ["assignments", "assignmentCode"],
    INVOICE: ["invoices", "invoiceNumber"],
    QUOTE: ["quotes", "quoteNumber"],
    EXPENSES: ["expenses", "expenseCode"],
    EXPENSE: ["expenses", "expenseCode"],
    MAINTENANCE: ["maintenances", "maintenanceCode"],
    TIMESHEET: ["timesheets", "timesheetCode"],
    DETOUR_TEMPLATE: ["detour_service_templates", "templateCode"],
};

/**
 * Looks up the business codes (e.g. VEH-1001) for the entities referenced by audit entries.
 * Returns Map keyed "TYPE:id" -> code. Deleted records simply have no entry (caller falls back to "#id").
 */
export async function resolveEntityCodes(entries) {
    const idsByType = new Map();
    for (const entry of entries) {
        const type = String(entry.entityType || "").toUpperCase();
        const id = Number(entry.entityId);
        if (!CODE_SOURCES[type] || !(id > 0)) continue;
        if (!idsByType.has(type)) idsByType.set(type, new Set());
        idsByType.get(type).add(id);
    }

    const codes = new Map();
    await Promise.all([...idsByType].map(async ([type, ids]) => {
        const [table, column] = CODE_SOURCES[type];
        try {
            const idList = [...ids];
            const [rows] = await db.query(
                `SELECT id, \`${column}\` AS code FROM \`${table}\` WHERE id IN (?)`,
                [idList]
            );
            for (const row of rows) if (row.code) codes.set(`${type}:${row.id}`, row.code);
        } catch (error) {
            console.error(`Audit code lookup failed for ${table}:`, error.message);
        }
    }));
    return codes;
}
