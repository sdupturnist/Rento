import { NextResponse } from "next/server";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { readCronJobs } from "@/app/lib/cron-v2/jobs-store";

export async function GET() {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        const canView = await verifySessionPermission(session, "Settings", "View");
        if (!canView) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

        const jobs = await readCronJobs().catch(() => []);
        return NextResponse.json({ jobs });
    } catch (error) {
        console.error("Cron jobs fetch error:", error);
        return NextResponse.json({ error: "Failed to fetch cron jobs." }, { status: 500 });
    }
}
