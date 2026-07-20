import { NextResponse } from "next/server";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { getStorageUsageStats, getMaxStorageBytes } from "@/app/lib/storage/usage-tracker";

export async function GET() {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

        const canView = await verifySessionPermission(session, "Settings", "View");
        if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const stats = await getStorageUsageStats();
        const maxStorageBytes = getMaxStorageBytes();
        const driver = (process.env.STORAGE_DRIVER || "local").trim().toLowerCase();

        return NextResponse.json({
            driver,
            bucket: driver === "s3" ? process.env.S3_BUCKET?.trim() || null : null,
            keyPrefix: driver === "s3" ? process.env.S3_KEY_PREFIX?.trim() || null : null,
            bytesUsed: Number(stats.bytesUsed) || 0,
            fileCount: Number(stats.fileCount) || 0,
            maxStorageBytes,
            lastRecalculatedAt: stats.lastRecalculatedAt || null,
            updatedAt: stats.updatedAt || null,
        });
    } catch (error) {
        console.error("Error fetching storage usage:", error);
        return NextResponse.json({ message: "Failed to fetch storage usage" }, { status: 500 });
    }
}
