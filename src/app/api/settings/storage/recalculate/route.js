import { NextResponse } from "next/server";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { recalculateStorageUsage } from "@/app/lib/storage";
import { getMaxStorageBytes } from "@/app/lib/storage/usage-tracker";
import { logActivity } from "@/app/lib/logger";

// Full backend scan (S3 ListObjectsV2 sum, or a local-disk walk) to correct
// the cached storage-usage counter's drift. Deliberately not on the hot
// path — can take a while against a large bucket/directory, so it's a
// manual, on-demand action from Settings → Storage.
export async function POST() {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

        const canEdit = await verifySessionPermission(session, "Settings", "Edit");
        if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const { bytesUsed, fileCount } = await recalculateStorageUsage();
        await logActivity("SETTINGS", 0, "UPDATE", `Storage usage recalculated: ${fileCount} file(s), ${bytesUsed} bytes`);

        return NextResponse.json({
            bytesUsed,
            fileCount,
            maxStorageBytes: getMaxStorageBytes(),
        });
    } catch (error) {
        console.error("Error recalculating storage usage:", error);
        return NextResponse.json({ message: "Failed to recalculate storage usage" }, { status: 500 });
    }
}
