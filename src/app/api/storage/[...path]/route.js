import { NextResponse } from "next/server";
import mime from "mime-types";
import { getSession } from "@/app/lib/auth";
import { readFileFromStorage } from "@/app/lib/storage";

export async function GET(_request, { params }) {
    try {
        const { path: segments } = await params;
        if (!segments || segments.length === 0) {
            return NextResponse.json({ message: "File not found" }, { status: 404 });
        }

        if (segments.some((s) => s.includes("..") || s.includes("/") || s.includes("\\"))) {
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        }

        // Branding assets (logo/favicon) must be publicly viewable on the login page,
        // which is rendered before a session exists.
        const isPublicAsset = segments[0] === "branding";
        if (!isPublicAsset) {
            const session = await getSession();
            if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }

        const key = segments.join("/");
        const data = await readFileFromStorage(key);
        const contentType = mime.lookup(key) || "application/octet-stream";

        return new NextResponse(data, {
            status: 200,
            headers: {
                "Content-Type": contentType,
                "Cache-Control": "public, max-age=31536000, immutable",
            },
        });
    } catch {
        return NextResponse.json({ message: "File not found" }, { status: 404 });
    }
}

