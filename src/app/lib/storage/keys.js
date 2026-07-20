import path from "path";
import { sanitizeRelativeFolder, sanitizeFileName } from "@/app/lib/file-storage";

// Backend-agnostic relative path used as the storage key for both the local
// and S3 adapters, e.g. "vehicle/123/attachments/1699-uuid-doc.pdf".
export function buildStorageKey(folder = "", fileName = "") {
    const safeFolder = sanitizeRelativeFolder(folder);
    const safeFile = sanitizeFileName(fileName || "file");
    return safeFolder ? `${safeFolder}/${safeFile}` : safeFile;
}

// Reverses buildUploadUrl()/urlFromKey() — strips the serving-route prefix and
// re-sanitizes each segment so a stored URL can never be used to escape the
// storage root, regardless of which backend is active.
export function keyFromUrl(url) {
    if (!url) return null;
    const stripped = String(url).replace(/^\/api\/(uploads|storage)\//, "");
    const segments = stripped.split("/").filter(Boolean);
    if (segments.length === 0) return null;
    if (segments.some((s) => s.includes("..") || s.includes("\\"))) return null;
    return segments.map((s) => path.basename(s)).join("/");
}

export function urlFromKey(key = "") {
    return `/api/uploads/${String(key || "").split("/").filter(Boolean).join("/")}`;
}
