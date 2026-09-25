import { NextResponse } from "next/server";
import { authorize, buildTemplate } from "@/app/lib/import-export/runner";

export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
    try {
        const { entity: entityKey } = await params;
        // The sample only exposes lookup values a user of the module can already see.
        const { entity, response } = await authorize(entityKey, "template");
        if (response) return response;
        return await buildTemplate(entity, request);
    } catch (error) {
        console.error("Excel sample error:", error);
        return NextResponse.json({ message: "Error building sample file" }, { status: 500 });
    }
}
