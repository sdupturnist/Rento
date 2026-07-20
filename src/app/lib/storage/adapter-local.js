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

    async list(prefix = "") {
        const root = getUploadRootDir();
        const startDir = prefix ? path.join(root, ...prefix.split("/").filter(Boolean)) : root;
        const out = [];
        await walk(startDir, sanitizePrefix(prefix), out);
        return out;
    },
};

function sanitizePrefix(prefix) {
    return String(prefix || "").split("/").filter(Boolean).join("/");
}
