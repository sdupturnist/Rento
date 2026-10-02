import { verifySessionPermission } from "@/app/lib/permissions";

// RBAC for /api/upload and /api/upload/cleanup. The permission is derived from the
// first folder segment of the storage key (e.g. "vehicle/12/attachments" -> Vehicles).
// Any listed action is enough: forms upload while creating (Add/Create) or editing (Edit),
// and several create routes are gated on Edit (or Create for expenses) rather than Add.
// "user" is the self-service profile avatar folder (no module permission governs a user's
// own profile) so it only needs a session. Unknown folders require Settings:Edit.
const ADD_EDIT = ["Add", "Edit"];
export const FOLDER_PERMISSIONS = {
    vehicle: { module: "Vehicles", actions: ADD_EDIT },
    operator: { module: "Operators", actions: ADD_EDIT },
    customer: { module: "Customers", actions: ADD_EDIT },
    client: { module: "Customers", actions: ADD_EDIT },
    project: { module: "Projects", actions: ADD_EDIT },
    assignment: { module: "Assignment", actions: ADD_EDIT },
    invoice: { module: "Invoices", actions: ADD_EDIT },
    expense: { module: "Expenses", actions: ["Add", "Create", "Edit"] },
    maintenance: { module: "Maintenance", actions: ADD_EDIT },
    labour: { module: "Labours", actions: ADD_EDIT },
    material: { module: "Materials", actions: ADD_EDIT },
    detour: { module: "Detour Services", actions: ADD_EDIT },
    quote: { module: "Quotes", actions: ADD_EDIT },
    timesheet: { module: "Timesheet", actions: ["Generate", "Regenerate", "Approve", "Edit"] },
    "time-log": { module: "Daily Time Logs", actions: ADD_EDIT },
    user: null, // session only (profile avatar)
};

export function requiredPermissionsForFolder(folder = "") {
    const first = String(folder).split("/").filter(Boolean)[0];
    if (first && Object.prototype.hasOwnProperty.call(FOLDER_PERMISSIONS, first)) {
        return FOLDER_PERMISSIONS[first];
    }
    return { module: "Settings", actions: ["Edit"] };
}

export async function canUseUploadFolder(session, folder, verify = verifySessionPermission) {
    const req = requiredPermissionsForFolder(folder);
    if (req === null) return true;
    for (const action of req.actions) {
        if (await verify(session, req.module, action)) return true;
    }
    return false;
}
