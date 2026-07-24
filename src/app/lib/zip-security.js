import fs from "fs/promises";
import path from "path";
import AdmZip from "adm-zip";

// Bounds on what a backup zip is allowed to expand to, so a small crafted zip with an extreme
// compression ratio can't exhaust disk/memory during restore. Generous enough for a real
// database dump + uploaded-attachments backup, far below what a zip bomb would demand.
const MAX_ENTRIES = 50_000;
const MAX_ENTRY_UNCOMPRESSED_BYTES = 1 * 1024 * 1024 * 1024; // 1 GB per file
const MAX_TOTAL_UNCOMPRESSED_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB overall
const MAX_COMPRESSION_RATIO = 200; // uncompressed:compressed — flags classic zip-bomb entries

function validateZipEntries(zip, targetDir) {
    const baseDir = path.resolve(targetDir);
    const basePrefix = `${baseDir}${path.sep}`;

    const entries = zip.getEntries();
    if (entries.length > MAX_ENTRIES) {
        throw new Error(`Zip contains too many entries (${entries.length} > ${MAX_ENTRIES})`);
    }

    let totalUncompressed = 0;
    for (const entry of entries) {
        const normalizedName = String(entry.entryName || "").replace(/\\/g, "/");
        if (!normalizedName || normalizedName.startsWith("/") || /^[A-Za-z]:/.test(normalizedName)) {
            throw new Error(`Unsafe zip entry: ${entry.entryName}`);
        }

        const resolvedTarget = path.resolve(baseDir, normalizedName);
        if (resolvedTarget !== baseDir && !resolvedTarget.startsWith(basePrefix)) {
            throw new Error(`Refusing to extract entry outside target dir: ${entry.entryName}`);
        }

        const uncompressedSize = Number(entry.header?.size || 0);
        const compressedSize = Number(entry.header?.compressedSize || 0);

        if (uncompressedSize > MAX_ENTRY_UNCOMPRESSED_BYTES) {
            throw new Error(`Zip entry too large when uncompressed: ${entry.entryName}`);
        }
        if (compressedSize > 0 && uncompressedSize / compressedSize > MAX_COMPRESSION_RATIO) {
            throw new Error(`Zip entry has a suspicious compression ratio: ${entry.entryName}`);
        }

        totalUncompressed += uncompressedSize;
        if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
            throw new Error("Zip would expand beyond the allowed total size");
        }
    }
}

export async function extractZipBufferSafely(buffer, targetDir) {
    await fs.mkdir(targetDir, { recursive: true });
    const zip = new AdmZip(buffer);
    validateZipEntries(zip, targetDir);
    zip.extractAllTo(targetDir, true);
}
