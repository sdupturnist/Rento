import fs from "fs/promises";
import path from "path";
import { getUploadRootDir } from "@/app/lib/file-storage";

function resolvePath(key) {
    const segments = String(key || "")
        .split("/")
        .filter(Boolean)
        .map((s) => path.basename(s));
    if (segments.length === 0) throw new Error("Invalid storage key");
    return path.join(getUploadRootDir(), ...segments);
}

async function walk(dir, prefix, out) {
    let entries;
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
        return;
    }
    for (const entry of entries) {
        const absPath = path.join(dir, entry.name);
        const relKey = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            await walk(absPath, relKey, out);
        } else {
            out.push(relKey);
        }
    }
}

export const localAdapter = {
    async save({ key, buffer }) {
        const filePath = resolvePath(key);
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(filePath, buffer);
    },

    async read(key) {
        return fs.readFile(resolvePath(key));
    },

    async delete(key) {
        await fs.unlink(resolvePath(key)).catch((err) => {
            if (err?.code !== "ENOENT") throw err;
        });
    },

    async exists(key) {
        try {
            await fs.access(resolvePath(key));
            return true;
        } catch {
            return false;
        }
    },

    async stat(key) {
        try {
            const info = await fs.stat(resolvePath(key));
            return { exists: true, size: info.size };
        } catch {
            return { exists: false, size: 0 };
        }
    },

    async list(prefix = "") {
        const root = getUploadRootDir();
        const startDir = prefix ? path.join(root, ...prefix.split("/").filter(Boolean)) : root;
        const out = [];
        await walk(startDir, sanitizePrefix(prefix), out);
        return out;
    },

    // Full-scan byte total for the "Recalculate" action — walks every file
    // under the upload root (not just `prefix`) so drift from any source
    // (manual disk changes, a crash mid-request) can be corrected in one go.
    async usage(prefix = "") {
        const root = getUploadRootDir();
        const startDir = prefix ? path.join(root, ...prefix.split("/").filter(Boolean)) : root;
        const keys = [];
        await walk(startDir, sanitizePrefix(prefix), keys);
        let bytesUsed = 0;
        for (const key of keys) {
            const info = await fs.stat(path.join(root, ...key.split("/"))).catch(() => null);
            bytesUsed += info?.size || 0;
        }
        return { bytesUsed, fileCount: keys.length };
    },
};

function sanitizePrefix(prefix) {
    return String(prefix || "").split("/").filter(Boolean).join("/");
}
