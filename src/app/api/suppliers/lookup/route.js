import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { hasAnyPermission } from "@/app/lib/permissions";

// Pick-list for the expense / maintenance forms. Readable by Suppliers:View or anyone who can view / add / edit expenses or
// maintenance. Any supplier works there (workshops, vendors, ...), not only vehicle owners.
const PAIRS = [
    ["Suppliers", "View"],
    ...["Expenses", "Maintenance"].flatMap((m) => ["View", "Add", "Edit"].map((a) => [m, a])),
];

export async function GET() {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        if (!(await hasAnyPermission(session, PAIRS))) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        const [rows] = await dbTenant("SELECT id, supplierCode, name, company, trn, isVehicleOwner FROM `suppliers` WHERE status = 'ACTIVE' ORDER BY name ASC");
        return NextResponse.json({ suppliers: rows });
    } catch (error) {
        console.error("Error fetching supplier lookup:", error);
        return NextResponse.json({ message: "Error fetching suppliers" }, { status: 500 });
    }
}
