import { NextResponse } from "next/server";
import { dbTenant, acquireNamedLock } from "@/app/lib/db";
import { generateDailyTimeLogs } from "@/app/services/timeLogGenerator";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";

export async function POST(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

        const canEdit = await verifySessionPermission(session, "Settings", "Edit");
        if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const { date } = await request.json().catch(() => ({}));
        const targetDate = date ? new Date(date) : new Date();
        // Same named lock the cron daemon takes for this job, so a manual run and the scheduled
        // run (or two manual runs) can't generate at the same time and trip each other's inserts.
        const lock = await acquireNamedLock("rento:cron:daily_time_logs");
        if (!lock) {
            return NextResponse.json({
                success: false,
                message: "Time log generation is already running (scheduled or manual). Please try again in a minute."
            }, { status: 409 });
        }
        let result;
        try {
            result = await generateDailyTimeLogs(targetDate);
        } finally {
            await lock.release();
        }
        
        await logActivity("ADMIN", 0, "GENERATE_TIME_LOGS", `Auto-log generation run: ${result.created} created, ${result.skipped} skipped, ${result.conflicted || 0} conflicted`);
        return NextResponse.json({
            success: true,
            message: `Generated ${result.created} logs. Skipped ${result.skipped}.`
                + (result.conflicted ? ` ${result.conflicted} skipped due to a shift-time conflict — needs manual review.` : ""),
            data: result
        });
    }
    catch (error) {
        console.error("Error running auto-log generation:", error);
        return NextResponse.json({
            success: false,
            message: "Failed to generate logs"
        }, { status: 500 });
    }
}
