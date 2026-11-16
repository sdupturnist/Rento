import { NextResponse } from "next/server";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { listQuoteOptions, normalizeQuoteId } from "@/app/lib/assignment-quote";

// Quotations the assignment form may link to (customer + project scoped). Gated on the
// Assignment permissions, not Quotes > View, so a user who can book assignments can pick the
// quote without needing access to the Quotes module.
export async function GET(request) {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const allowed = (await verifySessionPermission(session, "Assignment", "Add"))
        || (await verifySessionPermission(session, "Assignment", "Edit"));
    if (!allowed) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const customerId = normalizeQuoteId(searchParams.get("customerId"));
    const projectId = normalizeQuoteId(searchParams.get("projectId"));
    const includeId = normalizeQuoteId(searchParams.get("includeId"));
    if (!customerId) return NextResponse.json([]);
    try {
        return NextResponse.json(await listQuoteOptions({ customerId, projectId, includeId }));
    } catch (error) {
        console.error("Failed to load quote options:", error);
        return NextResponse.json({ message: "Failed to load quotations" }, { status: 500 });
    }
}
