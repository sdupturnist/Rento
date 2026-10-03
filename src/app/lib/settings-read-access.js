import { verifySessionPermission } from "@/app/lib/permissions";
import { apiSessionHasScope } from "@/app/lib/api-keys";

// Read access for the settings GETs that ordinary-user forms depend on (company / invoice /
// quote / assignment / timesheet settings). Those forms (InvoiceForm, QuoteForm, AssignmentForm,
// TimesheetGenerator, the app store, ...) load defaults such as currency, VAT %, due days or
// shift hours from these endpoints. Requiring Settings:View made every user without it get a 403
// and silently fall back to AED / 8h / 0% VAT. Reads are therefore allowed for Settings:View
// OR any of the consuming module's own permissions. Writes (POST/PUT) stay Settings:Edit.
const FORM_ACTIONS = ["View", "Add", "Edit"];

export const SETTINGS_READ_CONSUMERS = {
    company: [
        "Dashboard", "Vehicles", "Operators", "Materials", "Labours", "Detour Services",
        "Customers", "Projects", "Assignment", "Daily Time Logs", "Timesheet", "Invoices",
        "Quotes", "Expenses", "Maintenance", "Reports",
    ].map((module) => ({ module, actions: FORM_ACTIONS })),
    invoice: [{ module: "Invoices", actions: FORM_ACTIONS }],
    quote: [{ module: "Quotes", actions: FORM_ACTIONS }],
    // "List View" is the legacy name aliased to "View" for the Assignment module.
    assignment: [{ module: "Assignment", actions: [...FORM_ACTIONS, "List View"] }],
    timesheet: [{ module: "Timesheet", actions: ["View", "Generate", "Regenerate", "Approve", "Edit", "Add"] }],
};

export async function canReadSettings(session, kind, deps = {}) {
    const verify = deps.verify || verifySessionPermission;
    if (!session) return false;
    if (await verify(session, "Settings", "View")) return true;

    const consumers = SETTINGS_READ_CONSUMERS[kind] || [];
    if (session.isApi) {
        return consumers.some((c) => c.actions.some((a) => apiSessionHasScope(session, c.module, a)));
    }
    if (!session.roleId) return false;

    const query = deps.query || (async (sql, params) => {
        const { dbTenant } = await import("@/app/lib/db");
        return dbTenant(sql, params);
    });
    try {
        const clauses = [];
        const params = [Number(session.roleId)];
        for (const c of consumers) {
            clauses.push(`(p.module = ? AND p.action IN (${c.actions.map(() => "?").join(",")}))`);
            params.push(c.module, ...c.actions);
        }
        if (clauses.length === 0) return false;
        const [rows] = await query(
            `SELECT 1 AS ok FROM permissions p JOIN role_permissions rp ON rp.permissionId = p.id
             WHERE rp.roleId = ? AND (${clauses.join(" OR ")}) LIMIT 1`,
            params
        );
        return !!rows?.length;
    } catch (error) {
        console.error("Error checking settings read access:", error);
        return false;
    }
}
