import { dbTenant, getTenantPool } from "@/app/lib/db";
import { attachmentUrlError } from "@/app/lib/upload-url";

// Multiple timesheet attachments per invoice (v3.18.0). Each file carries its own
// "This is a signed timesheet" flag and signature date.
//
// The single legacy columns on `invoices` (attachmentPath / attachmentName / isSignedTimesheet /
// signatureDate) are kept and always MIRROR this table after a save (first file, any-signed,
// latest signature date) so older readers keep working. An invoice that has never been saved
// since this table existed has no rows here: its legacy single attachment is shown instead
// (see getInvoiceAttachments), and the first save copies it in.
export async function ensureInvoiceAttachmentsTable() {
    const pool = getTenantPool();
    await pool.query(`
        CREATE TABLE IF NOT EXISTS \`invoice_attachments\` (
            \`id\` INT NOT NULL AUTO_INCREMENT,
            \`invoiceId\` INT NOT NULL,
            \`filePath\` VARCHAR(500) NOT NULL,
            \`fileName\` VARCHAR(255) NULL,
            \`isSignedTimesheet\` TINYINT(1) NOT NULL DEFAULT 0,
            \`signatureDate\` DATETIME NULL DEFAULT NULL,
            \`sortOrder\` INT NOT NULL DEFAULT 0,
            \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
            PRIMARY KEY (\`id\`),
            KEY \`invoice_attachments_invoiceId_idx\` (\`invoiceId\`),
            CONSTRAINT \`invoice_attachments_invoiceId_fkey\` FOREIGN KEY (\`invoiceId\`) REFERENCES \`invoices\` (\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
}

function legacyAttachment(invoice) {
    if (!invoice?.attachmentPath) return [];
    return [{
        id: null,
        filePath: invoice.attachmentPath,
        fileName: invoice.attachmentName || null,
        isSignedTimesheet: invoice.isSignedTimesheet ? 1 : 0,
        signatureDate: invoice.isSignedTimesheet ? (invoice.signatureDate || null) : null,
    }];
}

// Rows for an invoice, or the legacy single attachment when it has none yet.
export async function getInvoiceAttachments(invoice, exec = dbTenant) {
    await ensureInvoiceAttachmentsTable();
    const [rows] = await exec(
        "SELECT id, filePath, fileName, isSignedTimesheet, signatureDate FROM `invoice_attachments` WHERE invoiceId = ? ORDER BY sortOrder ASC, id ASC",
        [invoice.id]
    );
    return rows && rows.length > 0 ? rows : legacyAttachment(invoice);
}

// Validates the client list against what is already stored. Returns { list } or { error }.
// A path may be saved when it is a freshly uploaded file or one this invoice already has.
export function normalizeAttachmentsInput(input, previousAttachments = []) {
    if (!Array.isArray(input)) return { error: "Attachments must be a list" };
    if (input.length > 20) return { error: "At most 20 attachments per invoice" };
    const previousPaths = new Set(previousAttachments.map((a) => a.filePath));
    const seen = new Set();
    const list = [];
    for (const raw of input) {
        const filePath = typeof raw?.filePath === "string" ? raw.filePath.trim() : "";
        if (!filePath || seen.has(filePath)) continue;
        const err = attachmentUrlError(filePath, previousPaths.has(filePath) ? filePath : null, "Attachment");
        if (err) return { error: err };
        seen.add(filePath);
        const signed = !!raw.isSignedTimesheet && raw.isSignedTimesheet !== "0";
        const date = signed && raw.signatureDate ? new Date(raw.signatureDate) : null;
        list.push({
            filePath,
            fileName: raw.fileName ? String(raw.fileName).slice(0, 255) : null,
            isSignedTimesheet: signed ? 1 : 0,
            signatureDate: date && !isNaN(date.getTime()) ? date : null,
        });
    }
    return { list };
}

// Legacy column values that mirror a normalized list.
export function legacyColumnsFor(list) {
    const first = list[0] || null;
    const signed = list.filter((a) => a.isSignedTimesheet);
    const latestDate = signed
        .map((a) => a.signatureDate)
        .filter(Boolean)
        .sort((a, b) => new Date(b) - new Date(a))[0] || null;
    return {
        attachmentPath: first ? first.filePath : null,
        attachmentName: first ? first.fileName : null,
        isSignedTimesheet: signed.length > 0 ? 1 : 0,
        signatureDate: latestDate,
    };
}

// Older single-file request shape (attachmentPath / attachmentName / isSignedTimesheet /
// signatureDate) -> the list shape, so a stale browser tab or an API client still writes through
// invoice_attachments instead of leaving the table out of step. Returns null when the request does
// not touch the attachment at all. A new single file replaces the FIRST stored file (the one the
// legacy columns mirror) and keeps the rest.
export function legacyBodyToAttachments(body, previousAttachments = []) {
    if (!body || body.attachmentPath === undefined) return null;
    if (!body.attachmentPath) return [];
    const first = {
        filePath: body.attachmentPath,
        fileName: body.attachmentName ?? (previousAttachments[0]?.filePath === body.attachmentPath ? previousAttachments[0].fileName : null),
        isSignedTimesheet: body.isSignedTimesheet !== undefined ? body.isSignedTimesheet : previousAttachments[0]?.isSignedTimesheet,
        signatureDate: body.signatureDate !== undefined ? body.signatureDate : previousAttachments[0]?.signatureDate,
    };
    return [first, ...previousAttachments.slice(1)];
}

// Replaces the invoice's attachment rows and mirrors the legacy columns. `exec` is either
// dbTenant or a transaction's tx.execute (same (sql, params) signature).
// `keepSigned` = { isSignedTimesheet, signatureDate } to keep on the invoice when there were no
// files before and none now: an invoice may be marked signed without any file attached, and a
// save that never touched files must not silently clear that.
export async function replaceInvoiceAttachments(exec, invoiceId, list, { previousAttachments = [], keepSigned = null } = {}) {
    await exec("DELETE FROM `invoice_attachments` WHERE invoiceId = ?", [invoiceId]);
    for (const [idx, a] of list.entries()) {
        await exec(
            "INSERT INTO `invoice_attachments` (invoiceId, filePath, fileName, isSignedTimesheet, signatureDate, sortOrder) VALUES (?, ?, ?, ?, ?, ?)",
            [invoiceId, a.filePath, a.fileName, a.isSignedTimesheet, a.signatureDate, idx]
        );
    }
    const legacy = legacyColumnsFor(list);
    if (list.length === 0 && previousAttachments.length === 0 && keepSigned) {
        const signed = !!keepSigned.isSignedTimesheet && keepSigned.isSignedTimesheet !== "0";
        const date = signed && keepSigned.signatureDate ? new Date(keepSigned.signatureDate) : null;
        legacy.isSignedTimesheet = signed ? 1 : 0;
        legacy.signatureDate = date && !isNaN(date.getTime()) ? date : null;
    }
    await exec(
        "UPDATE `invoices` SET attachmentPath = ?, attachmentName = ?, isSignedTimesheet = ?, signatureDate = ?, updatedAt = NOW() WHERE id = ?",
        [legacy.attachmentPath, legacy.attachmentName, legacy.isSignedTimesheet, legacy.signatureDate, invoiceId]
    );
    return legacy;
}

// Stored files that are no longer referenced after a save (to delete from storage).
export function removedAttachmentPaths(previousAttachments, list) {
    const keep = new Set(list.map((a) => a.filePath));
    return previousAttachments.map((a) => a.filePath).filter((p) => p && !keep.has(p));
}
