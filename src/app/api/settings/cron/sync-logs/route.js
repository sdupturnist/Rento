import { NextResponse } from "next/server";
import { syncFinalizedLogsToS3 } from "@/app/lib/log-sync";
import { verifyCronSecret } from "@/app/lib/cron-secret";

// Triggered once a day by RENT_CRON (see RENT_CRON/index.js) — same
// Bearer CRON_SECRET auth as /api/settings/cron/sync and /api/settings/cron/log.
export async function POST(req) {
    const authHeader = req.headers.get("authorization");
    const secret = authHeader?.startsWith("Bearer ") ? authHeader.substring(7) : null;

    if (!verifyCronSecret(secret)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const dryRun = new URL(req.url).searchParams.get("dryRun") === "true";
        const result = await syncFinalizedLogsToS3({ dryRun });
        return NextResponse.json(result);
    } catch (error) {
        console.error("Log S3 sync API error:", error);
        return NextResponse.json({ error: "Sync failed" }, { status: 500 });
    }
}
