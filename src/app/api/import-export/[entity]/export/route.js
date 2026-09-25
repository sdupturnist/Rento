import { NextResponse } from "next/server";
import { authorize, buildExport } from "@/app/lib/import-export/runner";

export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
    try {
        const { entity: entityKey } = await params;
        const { entity, response } = await authorize(entityKey, "export");
        if (response) return response;
        return await buildExport(entity, request);
    } catch (error) {
        console.error("Excel export error:", error);
        return NextResponse.json({ message: "Error exporting to Excel" }, { status: 500 });
    }
}
