import { NextResponse } from "next/server";
import { getSession } from "@/app/lib/auth";
import { deleteFilesByUrl } from "@/app/lib/storage";
import { keyFromUrl } from "@/app/lib/storage/keys";
import { pathContainsLogSegment } from "@/app/lib/log-paths";

// Best-effort cleanup for files that were uploaded immediately on file-input
// selection (before the owning record/id existed) but whose edit session
// ended without a save — e.g. the user picked a file then clicked Cancel or
// navigated away. Called by useUploadCleanup(); never fails the caller.
const MAX_URLS_PER_REQUEST = 20;

// This endpoint has no way to verify the caller actually uploaded a given URL in this
// session (uploads happen before any owning record/id exists, so there's nothing to check
// permission against) — so at minimum, never allow it to touch reserved log directories or
// the publicly-served branding assets, regardless of who calls it or what URL they supply.
function isDeletableByCleanup(url) {
    const key = keyFromUrl(url);
    if (!key) return false;
    const segments = key.split("/").filter(Boolean);
    if (pathContainsLogSegment(segments)) return false;
    if (segments[0] === "branding") return false;
    return true;
}

export async function POST(request) {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

    const body = await request.json().catch(() => null);
    const urls = Array.isArray(body?.urls)
        ? body.urls.filter((u) => typeof u === "string" && u && isDeletableByCleanup(u)).slice(0, MAX_URLS_PER_REQUEST)
        : [];

    await deleteFilesByUrl(urls);
    return NextResponse.json({ ok: true });
}
