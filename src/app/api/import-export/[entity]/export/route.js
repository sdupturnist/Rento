import { NextResponse } from "next/server";
import { authorize, buildExport } from "@/app/lib/import-export/runner";
import { logActivity } from "@/app/lib/logger";

export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
    try {
        const { entity: entityKey } = await params;
        const { entity, response } = await authorize(entityKey, "export");
        if (response) return response;
        const exported = await buildExport(entity, request);
        // Bulk data leaving the system is an auditable event (imports are already logged per record).
        if (exported?.ok !== false) await logActivity("EXPORT", 0, "EXPORT_EXCEL", `Exported ${entityKey} to Excel`);
        return exported;
    } catch (error) {
        console.error("Excel export error:", error);
        return NextResponse.json({ message: "Error exporting to Excel" }, { status: 500 });
    }
}
