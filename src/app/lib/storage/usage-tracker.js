import { dbTenant } from "@/app/lib/db";

// Cached running total of bytes/files in storage (local disk or S3),
// updated on every saveFile/deleteFile so Settings → Storage and the
// upload-quota check (MAX_STORAGE_MB) never need a live bucket/disk scan.
// The counter can drift from reality (files added/removed outside the app,
// a crash mid-request) — recalculateStorageUsage() below is the self-heal.
const ROW_ID = 1;

async function ensureRow() {
    await dbTenant(
        "INSERT IGNORE INTO `storage_usage_stats` (id, bytesUsed, fileCount, updatedAt) VALUES (?, 0, 0, NOW())",
        [ROW_ID]
    );
}

export async function getStorageUsageStats() {
    const [rows] = await dbTenant(
        "SELECT bytesUsed, fileCount, lastRecalculatedAt, updatedAt FROM `storage_usage_stats` WHERE id = ?",
        [ROW_ID]
    );
    if (rows.length > 0) return rows[0];
    await ensureRow();
    return { bytesUsed: 0, fileCount: 0, lastRecalculatedAt: null, updatedAt: null };
}

export async function incrementStorageUsage(bytes) {
    if (!bytes || bytes <= 0) return;
    await ensureRow();
    await dbTenant(
        "UPDATE `storage_usage_stats` SET bytesUsed = bytesUsed + ?, fileCount = fileCount + 1, updatedAt = NOW() WHERE id = ?",
        [bytes, ROW_ID]
    );
}

export async function decrementStorageUsage(bytes) {
    if (!bytes || bytes <= 0) return;
    await ensureRow();
    await dbTenant(
        "UPDATE `storage_usage_stats` SET bytesUsed = GREATEST(bytesUsed - ?, 0), fileCount = GREATEST(fileCount - 1, 0), updatedAt = NOW() WHERE id = ?",
        [bytes, ROW_ID]
    );
}

export async function setStorageUsageStats({ bytesUsed, fileCount }) {
    await ensureRow();
    await dbTenant(
        "UPDATE `storage_usage_stats` SET bytesUsed = ?, fileCount = ?, lastRecalculatedAt = NOW(), updatedAt = NOW() WHERE id = ?",
        [bytesUsed, fileCount, ROW_ID]
    );
}

// Max storage ceiling from env, in bytes. Unset/blank/non-numeric => unlimited (null).
export function getMaxStorageBytes() {
    const raw = process.env.MAX_STORAGE_MB?.trim();
    if (!raw) return null;
    const mb = Number(raw);
    if (!Number.isFinite(mb) || mb <= 0) return null;
    return mb * 1024 * 1024;
}
