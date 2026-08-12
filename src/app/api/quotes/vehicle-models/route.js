import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";

/**
 * GET /api/quotes/vehicle-models — list of vehicle models (brand + model name)
 * for the Quote form's category-based vehicle picker. Quotes are priced by
 * brand+model, not a specific serialized unit (see QUOTE_MODULE_CHANGES.md) —
 * a fleet's actual per-unit rate spread is too wide to auto-fill safely
 * (verified: this instance's own Wheel Loaders range 800-1100/day), so this
 * endpoint returns identity only; the rate is entered manually on the line.
 *
 * Deliberately its own endpoint rather than reusing /api/config/models: that
 * route gates on Settings/View (it's the admin fleet-config screen), which a
 * user with only Quotes permissions would not have.
 */
export async function GET() {
    const session = await verifySession();
    const canView = session ? await verifySessionPermission(session, "Quotes", "View") : false;
    if (!session || !canView) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    try {
        const [rows] = await dbTenant(`
            SELECT m.id, m.name, b.name as brandName
            FROM \`vehicle_models\` m
            LEFT JOIN \`vehicle_brands\` b ON b.id = m.brandId
            ORDER BY b.name ASC, m.name ASC
        `);
        return NextResponse.json(rows || []);
    } catch (error) {
        console.error("Failed to fetch vehicle models:", error);
        return NextResponse.json({ error: "Failed to fetch vehicle models" }, { status: 500 });
    }
}
