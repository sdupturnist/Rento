/**
 * Pure (DB-free) helpers shared by the Excel import/export framework.
 *
 * A "column" definition drives everything for an entity — the export header, the sample
 * template, the Instructions sheet and import validation — so the three files always agree
 * and an exported file can be edited and re-imported.
 *
 *   { key, header, type, required, values, min, max, maxLength, example, help, exportOnly }
 *   type: "text" | "number" | "int" | "date" | "enum" | "bool" | "lookup"
 *   ("lookup" is text that the entity's resolve() maps to an id.)
 */

export const MAX_IMPORT_ROWS = 2000;

export const TYPE_LABELS = {
    text: "Text",
    number: "Number",
    int: "Whole number",
    date: "Date (YYYY-MM-DD)",
    enum: "One of the listed values",
    bool: "Yes / No",
    lookup: "Must match an existing value (see below)",
};

/** "Total Quantity *" / "total  quantity" -> "total quantity" */
export function normalizeHeader(h) {
    return String(h ?? "").replace(/\*/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

export function headerLabel(col) {
    return col.required ? `${col.header} *` : col.header;
}

const isBlank = (v) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

function pad2(n) {
    return String(n).padStart(2, "0");
}

/** Returns "YYYY-MM-DD" or null when the value is not a recognisable calendar date. */
export function toIsoDate(v) {
    if (v instanceof Date) {
        if (Number.isNaN(v.getTime())) return null;
        return `${v.getFullYear()}-${pad2(v.getMonth() + 1)}-${pad2(v.getDate())}`;
    }
    const s = String(v).trim();
    let y, m, d;
    let match = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
    if (match) {
        [, y, m, d] = match;
    } else if ((match = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) {
        // Day-first — this app is UAE based.
        [, d, m, y] = match;
    } else {
        return null;
    }
    y = Number(y); m = Number(m); d = Number(d);
    const probe = new Date(Date.UTC(y, m - 1, d));
    if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return null;
    return `${y}-${pad2(m)}-${pad2(d)}`;
}

/**
 * SheetJS (cellDates) hands back a JS Date whose *local* calendar fields are the date shown in
 * Excel, but with a sub-minute error in some timezones (Asia/Dubai lands ~12s before midnight,
 * i.e. on the previous day). Nudging 30s forward before reading local fields fixes that.
 */
export function excelDateToIso(date) {
    return toIsoDate(new Date(date.getTime() + 30_000));
}

const BOOL_TRUE = new Set(["yes", "y", "true", "1"]);
const BOOL_FALSE = new Set(["no", "n", "false", "0"]);

/**
 * Coerces one raw cell to the column's type.
 * Returns { value } on success (value may be null for an empty optional cell) or { error }.
 */
export function coerceCell(col, raw) {
    if (isBlank(raw)) {
        if (col.default !== undefined) return { value: col.default };
        if (col.required) return { error: "is required" };
        return { value: null };
    }

    switch (col.type) {
        case "number":
        case "int": {
            let n = raw;
            if (typeof raw === "string") {
                const cleaned = raw.replace(/,/g, "").trim();
                n = cleaned === "" || Number.isNaN(Number(cleaned)) ? NaN : Number(cleaned);
            }
            if (typeof n !== "number" || !Number.isFinite(n)) return { error: "must be a number" };
            if (col.type === "int" && !Number.isInteger(n)) return { error: "must be a whole number" };
            if (col.min !== undefined && n < col.min) return { error: `must be at least ${col.min}` };
            if (col.max !== undefined && n > col.max) return { error: `must be at most ${col.max}` };
            return { value: n };
        }
        case "date": {
            const iso = toIsoDate(raw);
            if (!iso) return { error: "must be a valid date (YYYY-MM-DD)" };
            return { value: iso };
        }
        case "enum": {
            const norm = String(raw).trim().toUpperCase().replace(/[\s-]+/g, "_");
            const hit = col.values.find((v) => v === norm);
            if (!hit) return { error: `must be one of: ${col.values.join(", ")}` };
            return { value: hit };
        }
        case "bool": {
            const s = String(raw).trim().toLowerCase();
            if (BOOL_TRUE.has(s)) return { value: true };
            if (BOOL_FALSE.has(s)) return { value: false };
            return { error: "must be Yes or No" };
        }
        default: {
            // text / lookup. Numbers (phone, TRN typed as numbers in Excel) become strings.
            const s = String(raw).trim();
            if (col.maxLength && s.length > col.maxLength) return { error: `must be at most ${col.maxLength} characters` };
            return { value: s };
        }
    }
}

/**
 * Turns raw sheet rows ({ "Header *": cell, ... }) into typed records.
 * Rows that are entirely empty are skipped. Row numbers match the spreadsheet (header = row 1).
 * Unknown headers are reported in `ignoredColumns`; missing required headers fail the file.
 */
export function parseRows(columns, rawRows) {
    const importCols = columns.filter((c) => !c.exportOnly);
    const byHeader = new Map(importCols.map((c) => [normalizeHeader(c.header), c]));

    const seenHeaders = new Set();
    for (const row of rawRows) for (const h of Object.keys(row)) seenHeaders.add(h);

    const headerToCol = new Map();
    const ignoredColumns = [];
    for (const h of seenHeaders) {
        const col = byHeader.get(normalizeHeader(h));
        if (col) headerToCol.set(h, col);
        else if (String(h).trim() && !String(h).startsWith("__EMPTY")) ignoredColumns.push(String(h));
    }

    const present = new Set([...headerToCol.values()].map((c) => c.key));
    const missingColumns = importCols.filter((c) => c.required && c.default === undefined && !present.has(c.key)).map((c) => c.header);

    const records = [];
    const errors = [];
    rawRows.forEach((row, idx) => {
        const rowNumber = idx + 2;
        const nonEmpty = Object.entries(row).some(([h, v]) => headerToCol.has(h) && !isBlank(v));
        if (!nonEmpty) return;

        const data = {};
        for (const col of importCols) {
            const header = [...headerToCol.entries()].find(([, c]) => c === col)?.[0];
            const { value, error } = coerceCell(col, header === undefined ? undefined : row[header]);
            if (error) errors.push({ row: rowNumber, column: col.header, message: `${col.header} ${error}` });
            else data[col.key] = value;
        }
        records.push({ rowNumber, data });
    });

    return { records, errors, ignoredColumns, missingColumns };
}
