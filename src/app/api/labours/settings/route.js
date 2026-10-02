import { NextResponse } from "next/server";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { getLabourSettings } from "@/app/lib/labour-mode";

// Lightweight read of the labour mode / OT flag for client forms. Unlike
// /api/settings/master/labour-settings it does not need Settings/View. Reports is included because the Labour
// Person / Labour Utilization report pages gate themselves on the mode. Only the two
// non-sensitive flags (labourMode, labourOtEnabled) are returned.
export async function GET() {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const modules = ["Labours", "Assignment", "Quotes", "Timesheet", "Daily Time Logs", "Invoices", "Expenses", "Detour Services", "Reports"];
    let ok = false;
    for (const m of modules) {
        if (await verifySessionPermission(session, m, "View")) { ok = true; break; }
    }
    if (!ok) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    return NextResponse.json(await getLabourSettings());
}
