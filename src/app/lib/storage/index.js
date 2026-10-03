import { localAdapter } from "@/app/lib/storage/adapter-local";
import { keyFromUrl } from "@/app/lib/storage/keys";
import { logActivity } from "@/app/lib/logger";
import { isDeletableUploadUrl } from "@/app/lib/upload-url";
import { incrementStorageUsage, decrementStorageUsage, setStorageUsageStats } from "@/app/lib/storage/usage-tracker";

let cachedAdapter = null;
let cachedDriver = null;

async function resolveAdapter() {
    const driver = (process.env.STORAGE_DRIVER || "local").trim().toLowerCase();
    if (cachedAdapter && cachedDriver === driver) return cachedAdapter;

    if (driver === "s3") {
        const { s3Adapter } = await import("@/app/lib/storage/adapter-s3");
        cachedAdapter = s3Adapter;
    } else {
        cachedAdapter = localAdapter;
    }
    cachedDriver = driver;
    return cachedAdapter;
}

// The single configurable entry point for persisting/retrieving uploaded
// files. Every route that touches file bytes should go through these
// functions instead of calling fs/S3 directly, so the backend can be swapped
// via STORAGE_DRIVER without touching call sites.
export async function getStorage() {
    return resolveAdapter();
}

export async function saveFile({ key, buffer, contentType }) {
    const adapter = await resolveAdapter();
    const result = await adapter.save({ key, buffer, contentType });
    await incrementStorageUsage(buffer?.length || 0);
    return result;
}

export async function readFileFromStorage(key) {
    const adapter = await resolveAdapter();
    return adapter.read(key);
}

export async function deleteFile(key) {
    const adapter = await resolveAdapter();
    const info = adapter.stat ? await adapter.stat(key) : null;
    await adapter.delete(key);
    if (info?.exists) await decrementStorageUsage(info.size);
}

export async function fileExists(key) {
    const adapter = await resolveAdapter();
    return adapter.exists(key);
}

export async function listFiles(prefix = "") {
    const adapter = await resolveAdapter();
    return adapter.list(prefix);
}

// Full-scan of the active backend (S3 ListObjectsV2 sum, or a local-disk
// walk) — the ground truth used to correct the cached counter's drift.
// Only call this on demand (Settings → Storage → Recalculate), not on the
// hot path — it can be slow against a large bucket/directory.
export async function recalculateStorageUsage() {
    const adapter = await resolveAdapter();
    const { bytesUsed, fileCount } = await adapter.usage("");
    await setStorageUsageStats({ bytesUsed, fileCount });
    return { bytesUsed, fileCount };
}

// Best-effort cleanup of one or more stored URLs (e.g. the previous value of
// an attachment column before it's overwritten, or all attachments of a
// record being deleted). Never throws — a missing/already-gone file must not
// fail the request that's replacing or deleting the owning record.
export async function deleteFilesByUrl(urls = []) {
    // Only ever delete files that live in the upload store: a stored value that is not an
    // /api/uploads|storage (or legacy /uploads) URL (legacy/garbage/hostile) must never be turned into a storage key.
    const list = (Array.isArray(urls) ? urls : [urls]).filter((u) => u && isDeletableUploadUrl(u));
    if (list.length === 0) return;

    const results = await Promise.allSettled(
        list.map(async (url) => {
            const key = keyFromUrl(url);
            if (!key) return;
            await deleteFile(key);
        })
    );

    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length > 0) {
        await logActivity(
            "FILE",
            0,
            "DELETE_FAILED",
            `Failed to delete ${failed.length} of ${list.length} file(s) during cleanup: ${failed
                .map((r) => r.reason?.message || String(r.reason))
                .join("; ")}`
        );
    }
}
