import { NextResponse } from "next/server";
import { authorize, runImport } from "@/app/lib/import-export/runner";

export const dynamic = "force-dynamic";

/**
 * Body: { rows: [{ "<column header>": cell, ... }] } — the browser parses the .xlsx and sends
 * JSON, so uploaded workbooks are never parsed on the server. `?dryRun=1` validates only.
 */
export async function POST(request, { params }) {
    try {
        const { entity: entityKey } = await params;
        const { entity, response } = await authorize(entityKey, "import");
        if (response) return response;

        const body = await request.json().catch(() => null);
        const dryRun = new URL(request.url).searchParams.get("dryRun") === "1";
        const { status, body: result } = await runImport(entity, body?.rows, { dryRun, request });
        return NextResponse.json(result, { status });
    } catch (error) {
        console.error("Excel import error:", error);
        return NextResponse.json({ message: "Error importing from Excel" }, { status: 500 });
    }
}
