import { dbTenant, getTenantPool } from "@/app/lib/db";
import { ensureQuoteSchema } from "@/app/lib/quote-schema";

// Optional link from an assignment to the quotation it was booked from (v3.19.0).
// `assignments.quoteId` points at the exact quote revision picked. Quote revisions share one
// quoteNumber, so "has this quote got an assignment" is answered per quoteNumber: an assignment
// linked to Rev 1 still counts after the quote is revised to Rev 2.

let ensured = false;
export async function ensureAssignmentQuoteColumn() {
    if (ensured) return;
    await ensureQuoteSchema();
    const pool = getTenantPool();
    const [rows] = await pool.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assignments' AND COLUMN_NAME = 'quoteId'`
    );
    if (!rows || rows.length === 0) {
        await pool.query("ALTER TABLE `assignments` ADD COLUMN `quoteId` INT NULL DEFAULT NULL");
        await pool.query("ALTER TABLE `assignments` ADD KEY `assignments_quoteId_idx` (`quoteId`)");
        try {
            // Deleting a quote unlinks its assignments instead of blocking the delete.
            await pool.query("ALTER TABLE `assignments` ADD CONSTRAINT `assignments_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `quotes` (`id`) ON DELETE SET NULL ON UPDATE CASCADE");
        } catch (e) {
            console.error("assignments.quoteId foreign key not added (column still works):", e?.message);
        }
    }
    ensured = true;
}

// Quotes a new/edited assignment may link to: the customer's current (non-superseded) revisions
// for this project, plus the customer's quotes that have no project. `includeId` keeps the
// assignment's existing link in the list even if that revision has since been superseded.
export async function listQuoteOptions({ customerId, projectId, includeId = null }) {
    await ensureAssignmentQuoteColumn();
    if (!customerId) return [];
    const params = [customerId];
    let projectClause = "q.projectId IS NULL";
    if (projectId) {
        projectClause = "(q.projectId = ? OR q.projectId IS NULL)";
        params.push(projectId);
    }
    let includeClause = "";
    if (includeId) {
        includeClause = " OR (q.id = ? AND q.customerId = ?)";
        params.push(includeId, customerId);
    }
    const [rows] = await dbTenant(`
        SELECT q.id, q.quoteNumber, q.revision, q.status, q.date, q.validUntil, q.subject, q.reference,
               q.projectId, p.name AS project_name,
               (SELECT COUNT(*) FROM \`assignments\` a JOIN \`quotes\` q2 ON q2.id = a.quoteId WHERE q2.quoteNumber = q.quoteNumber) AS assignmentCount
        FROM \`quotes\` q
        LEFT JOIN \`projects\` p ON p.id = q.projectId
        WHERE (q.customerId = ? AND ${projectClause} AND q.isCurrent = 1 AND q.status <> 'SUPERSEDED')${includeClause}
        ORDER BY q.date DESC, q.id DESC
        LIMIT 200
    `, params);
    return (rows || []).map((r) => ({ ...r, assignmentCount: Number(r.assignmentCount || 0) }));
}

// Error message, or null when quoteId may be stored on an assignment for this customer/project.
// Superseded / rejected revisions are not blocked here: the dropdown already only offers current
// ones, and an edit must not fail because the linked revision was superseded later.
export async function assignmentQuoteError({ quoteId, customerId, projectId, isInternal }) {
    if (quoteId == null || quoteId === "" || Number(quoteId) === 0) return null;
    if (isInternal) return "An internal assignment cannot be linked to a quotation";
    const id = Number(quoteId);
    if (!Number.isInteger(id) || id <= 0) return "Invalid quotation";
    await ensureAssignmentQuoteColumn();
    const [rows] = await dbTenant("SELECT id, customerId, projectId FROM `quotes` WHERE id = ? LIMIT 1", [id]);
    const q = rows?.[0];
    if (!q) return "The selected quotation no longer exists";
    if (Number(q.customerId) !== Number(customerId)) return "The selected quotation belongs to a different customer";
    if (q.projectId != null && Number(q.projectId) !== Number(projectId)) return "The selected quotation is for a different project";
    return null;
}

export function normalizeQuoteId(value) {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : null;
}

// quoteNumber -> [{ id, assignmentCode, status, startDate, endDate, quoteId, quoteRevision }]
export async function assignmentsByQuoteNumbers(quoteNumbers) {
    const list = [...new Set((quoteNumbers || []).filter(Boolean))];
    const map = new Map();
    if (list.length === 0) return map;
    await ensureAssignmentQuoteColumn();
    const placeholders = list.map(() => "?").join(",");
    const [rows] = await dbTenant(`
        SELECT a.id, a.assignmentCode, a.status, a.startDate, a.endDate, a.quoteId,
               q.quoteNumber, q.revision AS quoteRevision
        FROM \`assignments\` a
        JOIN \`quotes\` q ON q.id = a.quoteId
        WHERE q.quoteNumber IN (${placeholders})
        ORDER BY a.startDate DESC, a.id DESC
    `, list);
    for (const r of rows || []) {
        if (!map.has(r.quoteNumber)) map.set(r.quoteNumber, []);
        map.get(r.quoteNumber).push(r);
    }
    return map;
}
