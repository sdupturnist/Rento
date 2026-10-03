import { NextResponse } from "next/server";
import mime from "mime-types";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { readFileFromStorage } from "@/app/lib/storage";
import { pathContainsLogSegment } from "@/app/lib/log-paths";
import { canReadStoredFile } from "@/app/lib/upload-permissions";

export async function GET(_request, { params }) {
    try {
        const { path: segments } = await params;
        if (!segments || segments.length === 0) {
            return NextResponse.json({ message: "File not found" }, { status: 404 });
        }

        if (segments.some((s) => s.includes("..") || s.includes("/") || s.includes("\\"))) {
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        }

        // Reserved log directories (audit/activity/cron) are never servable as generic
        // files — that would bypass the dedicated Audit Logs permission gate that
        // /api/audit-logs enforces for the exact same underlying data.
        if (pathContainsLogSegment(segments)) {
            const session = await getSession();
            const canView = session ? await verifySessionPermission(session, "Audit Logs", "View") : false;
            if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        } else {
            // Branding assets (logo/favicon) must be publicly viewable on the login page,
            // which is rendered before a session exists.
            const isPublicAsset = segments[0] === "branding";
            if (!isPublicAsset) {
                const session = await getSession();
                if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
                // Per-module read check for entity folders (vehicle/, operator/, invoice/, ...).
                if (!(await canReadStoredFile(session, segments))) {
                    return NextResponse.json({ message: "Forbidden" }, { status: 403 });
                }
            }
        }

        const key = segments.join("/");
        const data = await readFileFromStorage(key);
        const contentType = mime.lookup(key) || "application/octet-stream";

        return new NextResponse(data, {
            status: 200,
            headers: {
                "Content-Type": contentType,
                // Branding assets are public; everything else is private to the logged-in user
                // so a shared proxy cache can never replay a private document to someone else.
                "Cache-Control": segments[0] === "branding"
                    ? "public, max-age=31536000, immutable"
                    : "private, max-age=31536000, immutable",
            },
        });
    } catch {
        return NextResponse.json({ message: "File not found" }, { status: 404 });
    }
}

