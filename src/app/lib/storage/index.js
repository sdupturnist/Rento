import { localAdapter } from "@/app/lib/storage/adapter-local";
import { keyFromUrl } from "@/app/lib/storage/keys";
import { logActivity } from "@/app/lib/logger";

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
    return adapter.save({ key, buffer, contentType });
}

export async function readFileFromStorage(key) {
    const adapter = await resolveAdapter();
    return adapter.read(key);
}

export async function deleteFile(key) {
    const adapter = await resolveAdapter();
    return adapter.delete(key);
}

export async function fileExists(key) {
    const adapter = await resolveAdapter();
    return adapter.exists(key);
}

export async function listFiles(prefix = "") {
    const adapter = await resolveAdapter();
    return adapter.list(prefix);
}

// Best-effort cleanup of one or more stored URLs (e.g. the previous value of
// an attachment column before it's overwritten, or all attachments of a
// record being deleted). Never throws — a missing/already-gone file must not
// fail the request that's replacing or deleting the owning record.
export async function deleteFilesByUrl(urls = []) {
    const list = (Array.isArray(urls) ? urls : [urls]).filter(Boolean);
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
