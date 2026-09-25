import * as XLSX from "xlsx";
import { TYPE_LABELS, headerLabel, toIsoDate } from "./core";

/** Server-only workbook writing. Uploaded files are parsed in the browser, never here. */

/** Builds a workbook: a "Data" sheet plus (optionally) an "Instructions" sheet. */
export function buildWorkbook({ columns, rows, instructions, dataSheetName = "Data" }) {
    const header = columns.map(headerLabel);
    const aoa = [header, ...rows.map((r) => columns.map((c) => cellFor(c, r[c.key])))];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = columns.map((c) => ({
        wch: Math.min(40, Math.max(14, headerLabel(c).length + 2, ...rows.map((r) => String(r[c.key] ?? "").length + 2))),
    }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, dataSheetName);
    if (instructions) {
        const iws = XLSX.utils.aoa_to_sheet(instructions);
        iws["!cols"] = [{ wch: 28 }, { wch: 12 }, { wch: 40 }, { wch: 70 }];
        XLSX.utils.book_append_sheet(wb, iws, "Instructions");
    }
    return wb;
}

function cellFor(col, value) {
    if (value === null || value === undefined) return "";
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (value instanceof Date) return toIsoDate(value) ?? "";
    if (col.type === "number" || col.type === "int") {
        const n = Number(value);
        return Number.isFinite(n) ? n : String(value);
    }
    // Everything else is written as a string cell so Excel keeps leading zeros and "+971".
    return String(value);
}

/**
 * Rows for the "Instructions" sheet: how to fill the Data sheet, one line per column,
 * then the live lookup lists (vehicle types, licence types, ...).
 */
export function buildInstructions({ label, columns, notes = [], validValues = [] }) {
    const rows = [
        [`${label} import`],
        ["Fill in the 'Data' sheet, one record per row, then upload it with Import. Delete the example rows first."],
        ["Columns marked * are required. Headers must not be renamed. Codes (e.g. VEH-1001) are generated automatically."],
        ["Import only creates new records — rows that duplicate an existing record are rejected, and nothing is saved unless every row is valid."],
        ...notes.map((n) => [n]),
        [],
        ["Column", "Required", "Format", "Notes / allowed values"],
    ];
    for (const c of columns.filter((c) => !c.exportOnly)) {
        const allowed = c.type === "enum" ? c.values.join(", ") : "";
        rows.push([
            c.header,
            c.required ? "Yes" : "No",
            TYPE_LABELS[c.type] || "Text",
            [allowed, c.help].filter(Boolean).join(" — "),
        ]);
    }
    for (const group of validValues) {
        rows.push([], [group.title]);
        if (!group.values.length) rows.push(["(none configured yet)"]);
        for (const v of group.values) rows.push([v]);
    }
    return rows;
}

/** Returns the .xlsx bytes for a workbook. Write-only — uploads are never parsed on the server. */
export function workbookToBuffer(wb) {
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}
