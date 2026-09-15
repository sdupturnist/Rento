import path from "path";
import { getTenantDbName } from "@/app/lib/db-config";

function sanitizeSegment(value, fallback = "") {
    const clean = String(value || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^[-.]+|[-.]+$/g, "");
    return clean || fallback;
}

export function sanitizeRelativeFolder(folder = "") {
    return String(folder || "")
        .split("/")
        .map((s) => sanitizeSegment(s))
        .filter(Boolean)
        .join("/");
}

export function sanitizeFileName(fileName = "file") {
    const ext = path.extname(fileName || "");
    const base = path.basename(fileName || "file", ext);
    const safeBase = sanitizeSegment(base, "file");
    const safeExt = sanitizeSegment(ext.replace(".", ""), "");
    return safeExt ? `${safeBase}.${safeExt}` : safeBase;
}

export function getUploadRootDir() {
    const configured = process.env.UPLOAD_PATH?.trim();
    const resolved = configured
        ? path.resolve(configured)
        : path.join(process.cwd(), "storage", "uploads");

    // public/ is served statically by Next.js with zero auth — uploads must
    // never resolve there, or every tenant file becomes guessable/public.
    const publicRoot = path.join(process.cwd(), "public") + path.sep;
    if ((resolved + path.sep).startsWith(publicRoot)) {
        throw new Error("UPLOAD_PATH must not resolve inside the public/ directory");
    }

    return resolved;
}

// Returns the DB-name-based scope for file storage (e.g. "highway").
// Replaces the previous getScopeFromSubdomain() approach.
// Permanently disabled/empty to keep directory structures flat and direct.
export function getDbScope() {
    return "";
}

export function getScopeFromSubdomain(subdomain) {
    const safe = sanitizeSegment(subdomain, "");
    if (!safe) return "master";
    return safe === "master" ? "master" : safe;
}

export function getScopedDir(scope, folder = "") {
    const safeFolder = sanitizeRelativeFolder(folder);
    return safeFolder
        ? path.join(getUploadRootDir(), safeFolder)
        : getUploadRootDir();
}

export function buildUploadUrl(scope, folder = "", fileName = "") {
    const safeFolder = sanitizeRelativeFolder(folder);
    const safeFile = sanitizeFileName(fileName || "file");
    const parts = [];
    if (safeFolder) parts.push(...safeFolder.split("/"));
    parts.push(safeFile);
    return `/api/uploads/${parts.join("/")}`;
}

/**
 * Every legitimate attachment/document URL in this app comes from buildUploadUrl() above —
 * always a relative `/api/uploads/...` path, regardless of STORAGE_DRIVER (local vs S3 is an
 * implementation detail of how that route serves the file, not something reflected in the URL
 * shape). Entity attachment fields (assignments, vehicles, operators, clients) accept a
 * client-supplied `url` string with no other check, which is otherwise a stored-XSS vector: a
 * `javascript:`/`data:` URL rendered later in a plain `<a href>` executes in whoever's browser
 * clicks it. Use as a zod `.refine()` on any attachment/document url field.
 */
export function isSafeUploadUrl(url) {
    return typeof url === "string" && /^\/api\/uploads\//.test(url);
}

