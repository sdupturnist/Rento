import { NextResponse } from "next/server";
import { getSession } from "@/app/lib/auth";
import { deleteFilesByUrl } from "@/app/lib/storage";
import { keyFromUrl } from "@/app/lib/storage/keys";
import { canUseUploadFolder } from "@/app/lib/upload-permissions";
import { pathContainsLogSegment } from "@/app/lib/log-paths";

// Best-effort cleanup for files that were uploaded immediately on file-input
// selection (before the owning record/id existed) but whose edit session
// ended without a save — e.g. the user picked a file then clicked Cancel or
// navigated away. Called by useUploadCleanup(); never fails the caller.
const MAX_URLS_PER_REQUEST = 20;

// Authorization is RBAC by folder only (no per-user ownership check): the folder segment of each
// stored URL maps to a module and the caller needs Add/Edit on it (see upload-permissions.js).
// Reserved log directories and the publicly-served branding assets are never deletable here.
function cleanupKey(url) {
    const key = keyFromUrl(url);
    if (!key) return null;
    const segments = key.split("/").filter(Boolean);
    if (pathContainsLogSegment(segments)) return null;
    if (segments[0] === "branding") return null;
    return key;
}

export async function POST(request) {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

    const body = await request.json().catch(() => null);
    const candidates = Array.isArray(body?.urls)
        ? body.urls.filter((u) => typeof u === "string" && u && cleanupKey(u)).slice(0, MAX_URLS_PER_REQUEST)
        : [];

    const urls = [];
    const allowedByFolder = new Map();
    for (const url of candidates) {
        const folder = cleanupKey(url).split("/")[0];
        if (!allowedByFolder.has(folder)) allowedByFolder.set(folder, await canUseUploadFolder(session, folder));
        if (allowedByFolder.get(folder)) urls.push(url);
    }
    // Whole request is refused when nothing is permitted, so a role without access gets a clear 403.
    if (candidates.length > 0 && urls.length === 0) {
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }

    await deleteFilesByUrl(urls);
    return NextResponse.json({ ok: true });
}
