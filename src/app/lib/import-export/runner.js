import { NextResponse } from "next/server";
import { getTenantPool, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { revalidatePath } from "next/cache";
import { MAX_IMPORT_ROWS, headerLabel, parseRows } from "./core";
import { buildInstructions, buildWorkbook, workbookToBuffer } from "./workbook";
import { getEntity } from "./registry";
import { key } from "./lookups";

const MAX_ERRORS_RETURNED = 200;

/** Resolves the entity and checks the session; returns { entity } or { response }. */
export async function authorize(entityKey, action) {
    const entity = getEntity(entityKey);
    if (!entity) return { response: NextResponse.json({ message: "Unknown module" }, { status: 404 }) };
    const session = await getSession();
    if (!session) return { response: NextResponse.json({ message: "Unauthorized" }, { status: 401 }) };
    // Export needs View; import needs whatever permission this module's POST (create) needs.
    const needed = action === "import" ? entity.createAction : "View";
    const allowed = await verifySessionPermission(session, entity.module, needed);
    if (!allowed) return { response: NextResponse.json({ message: "Forbidden" }, { status: 403 }) };
    return { entity };
}

function xlsxResponse(buffer, filename) {
    return new NextResponse(buffer, {
        headers: {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="${filename}"`,
            "Cache-Control": "no-store",
        },
    });
}

const stamp = () => new Date().toISOString().slice(0, 10);

export async function buildExport(entity, request) {
    await entity.prepare?.(request);
    const rows = await entity.exportRows();
    const columns = [...(entity.exportLeadColumns || []), ...entity.columns];
    const wb = buildWorkbook({ columns, rows });
    return xlsxResponse(workbookToBuffer(wb), `${entity.filePrefix}-export-${stamp()}.xlsx`);
}

export async function buildTemplate(entity, request) {
    await entity.prepare?.(request);
    const ctx = await entity.loadContext();
    const columns = entity.columns.filter((c) => !c.exportOnly);
    const wb = buildWorkbook({
        columns,
        rows: entity.sampleRows(ctx),
        instructions: buildInstructions({
            label: entity.label,
            columns,
            notes: entity.notes || [],
            validValues: entity.validValues(ctx),
        }),
    });
    return xlsxResponse(workbookToBuffer(wb), `${entity.filePrefix}-import-sample.xlsx`);
}

function duplicateResponse(summary, errors) {
    return {
        status: 422,
        body: {
            ok: false, ...summary,
            message: `${new Set(errors.map((e) => e.row)).size} row(s) have problems. Nothing was imported.`,
            errorCount: errors.length,
            errors: errors.slice(0, MAX_ERRORS_RETURNED),
        },
    };
}

/** Rows that duplicate an existing record or repeat earlier in the file. Skips rows already in `errors`. */
export async function findDuplicateErrors(entity, records, errors) {
    const out = [];
    for (const unique of entity.uniqueKeys || []) {
        const existing = await unique.existing();
        const seen = new Map();
        for (const rec of records) {
            if (errors.some((e) => e.row === rec.rowNumber)) continue;
            const k = unique.get(rec.data);
            if (!k) continue;
            const norm = key(k);
            if (existing.has(norm)) {
                out.push({ row: rec.rowNumber, column: unique.column, message: `${unique.label} "${k}" already exists` });
            } else if (seen.has(norm)) {
                out.push({ row: rec.rowNumber, column: unique.column, message: `${unique.label} "${k}" is repeated (also on row ${seen.get(norm)})` });
            } else {
                seen.set(norm, rec.rowNumber);
            }
        }
    }
    return out;
}

const isEmptyVal = (v) => v === null || v === undefined || v === "";

/**
 * Rows that are the untouched example rows of the downloadable sample file: every non-empty example
 * value is still there. Importing them would create fake "Sample ..." records.
 */
export function findSampleRowErrors(entity, ctx, records, errors) {
    const importCols = entity.columns.filter((c) => !c.exportOnly);
    let samples;
    try {
        const raw = (entity.sampleRows(ctx) || []).map((r) => Object.fromEntries(importCols.map((c) => [headerLabel(c), r[c.key] ?? ""])));
        samples = parseRows(entity.columns, raw).records.map((r) => r.data);
    } catch {
        return [];
    }
    const out = [];
    for (const rec of records) {
        if (errors.some((e) => e.row === rec.rowNumber)) continue;
        const hit = samples.some((sd) => {
            const keys = Object.keys(sd).filter((k) => !isEmptyVal(sd[k]));
            return keys.length > 0 && keys.every((k) => String(rec.data[k] ?? "") === String(sd[k]));
        });
        if (hit) {
            out.push({ row: rec.rowNumber, column: "", message: "This is an unchanged example row from the sample file. Replace it with your own data or delete it before importing." });
        }
    }
    return out;
}

/**
 * Validates every row, and (unless dryRun) inserts them all in one transaction.
 * All-or-nothing: if any row has an error, nothing is written.
 */
export async function runImport(entity, rawRows, { dryRun, request }) {
    if (!Array.isArray(rawRows) || rawRows.length === 0) {
        return { status: 400, body: { ok: false, message: "The file has no data rows." } };
    }
    if (rawRows.length > MAX_IMPORT_ROWS) {
        return { status: 400, body: { ok: false, message: `Too many rows (${rawRows.length}). Import at most ${MAX_IMPORT_ROWS} rows at a time.` } };
    }

    await entity.prepare?.(request);
    // Optional per-entity gate (e.g. labour import must match the current Labour mode). Returns a
    // user-facing reason string, or null when the import may proceed.
    const blockedReason = await entity.importBlockedReason?.();
    if (blockedReason) return { status: 409, body: { ok: false, message: blockedReason } };
    const { records, errors, ignoredColumns, missingColumns } = parseRows(entity.columns, rawRows);
    if (missingColumns.length) {
        return { status: 400, body: { ok: false, message: `Missing required column(s): ${missingColumns.join(", ")}. Download the sample file to see the expected headers.` } };
    }
    if (records.length === 0) {
        return { status: 400, body: { ok: false, message: "The file has no data rows." } };
    }

    const ctx = await entity.loadContext();
    for (const rec of records) {
        // Skip lookup/duplicate checks for a row that already failed type validation.
        if (errors.some((e) => e.row === rec.rowNumber)) continue;
        const rowErrors = [];
        entity.resolve(rec.data, ctx, rowErrors);
        for (const e of rowErrors) errors.push({ row: rec.rowNumber, column: e.column, message: e.message });
    }

    const sampleErrors = findSampleRowErrors(entity, ctx, records, errors);
    errors.push(...sampleErrors);
    errors.push(...(await findDuplicateErrors(entity, records, errors)));

    errors.sort((a, b) => a.row - b.row);
    const summary = { total: records.length, ignoredColumns };
    if (errors.length) {
        return {
            status: 422,
            body: {
                ok: false, ...summary,
                message: `${new Set(errors.map((e) => e.row)).size} row(s) have problems. Nothing was imported.`,
                errorCount: errors.length,
                errors: errors.slice(0, MAX_ERRORS_RETURNED),
            },
        };
    }
    if (dryRun) return { status: 200, body: { ok: true, dryRun: true, ...summary } };

    // Serialise imports of the same module and re-run the duplicate checks while holding the lock, so two
    // concurrent imports (or an import racing another import's commit) cannot both pass the pre-check.
    // The lock lives on its own connection and is released only after the data transaction has committed.
    let created;
    const lockConn = await getTenantPool().getConnection();
    try {
        const lockName = `rento_import_${entity.key}`;
        const [[lockRow]] = await lockConn.query("SELECT GET_LOCK(?, 30) AS got", [lockName]);
        if (Number(lockRow?.got) !== 1) {
            return { status: 409, body: { ok: false, message: "Another import for this module is in progress. Please try again in a moment." } };
        }
        try {
            const dupErrors = await findDuplicateErrors(entity, records, []);
            if (dupErrors.length) return duplicateResponse(summary, dupErrors);
            try {
                created = await withTenantTransaction(async (tx) => {
                    const out = [];
                    for (const rec of records) out.push(await entity.insert(tx, rec.data, ctx));
                    return out;
                });
            } catch (error) {
                // A unique index (where one exists) caught a duplicate that slipped past the checks.
                if (error?.code === "ER_DUP_ENTRY") {
                    console.error("Excel import duplicate-key error:", error.sqlMessage || error.message);
                    return duplicateResponse(summary, [{ row: records[0].rowNumber, column: "", message: "A duplicate record already exists. Nothing was imported." }]);
                }
                throw error;
            }
        } finally {
            await lockConn.query("SELECT RELEASE_LOCK(?)", [lockName]).catch(() => {});
        }
    } finally {
        lockConn.release();
    }

    for (const c of created) {
        await logActivity(entity.activityType, c.id, "CREATE", `${c.description} (imported from Excel)`);
    }
    for (const path of entity.revalidate || []) revalidatePath(path);
    return { status: 200, body: { ok: true, dryRun: false, imported: created.length, ...summary } };
}
