import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { hasAnyPermission } from "@/app/lib/permissions";
import { isOwnerModuleEnabled } from "@/app/lib/owner-module";

// Pick-list for the expense / maintenance forms. Readable by Suppliers:View or anyone who can view / add / edit expenses or
// maintenance, or to add / edit a vehicle (third-party owner picker). Any supplier works there (workshops, vendors, ...), not only vehicle owners.
const PAIRS = [
    ["Suppliers", "View"],
    ...["Expenses", "Maintenance", "Vehicles"].flatMap((m) => ["View", "Add", "Edit"].map((a) => [m, a])),
];

export async function GET(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        if (!(await hasAnyPermission(session, PAIRS))) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        // Owner management switched off: there is no supplier list to pick from (forms fall back to typed text).
        if (!(await isOwnerModuleEnabled())) return NextResponse.json({ suppliers: [] });
        // ?owners=1 -> only suppliers flagged as vehicle owners (the vehicle form's third-party owner picker).
        const ownersOnly = new URL(request.url).searchParams.get("owners") === "1";
        const [rows] = await dbTenant(`SELECT id, supplierCode, name, company, trn, isVehicleOwner FROM \`suppliers\` WHERE status = 'ACTIVE'${ownersOnly ? " AND isVehicleOwner = 1" : ""} ORDER BY name ASC`);
        return NextResponse.json({ suppliers: rows });
    } catch (error) {
        console.error("Error fetching supplier lookup:", error);
        return NextResponse.json({ message: "Error fetching suppliers" }, { status: 500 });
    }
}
