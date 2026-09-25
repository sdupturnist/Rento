import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { coerceCell, excelDateToIso, normalizeHeader, parseRows, toIsoDate } from "./core";
import { buildInstructions, buildWorkbook, workbookToBuffer } from "./workbook";
import { materials } from "./entities/materials";

const cols = materials.columns;

/** What the browser does: read the .xlsx bytes back into header-keyed rows. */
function readBack(buffer, sheet = "Data") {
    const wb = XLSX.read(buffer, { type: "buffer", cellDates: true });
    return XLSX.utils.sheet_to_json(wb.Sheets[sheet], { raw: true, defval: null });
}

describe("coerceCell", () => {
    it("handles numbers, including strings with thousands separators", () => {
        expect(coerceCell({ type: "number", required: true, min: 0 }, "1,250.5")).toEqual({ value: 1250.5 });
        expect(coerceCell({ type: "number", min: 0 }, -1).error).toMatch(/at least 0/);
        expect(coerceCell({ type: "number" }, "abc").error).toMatch(/number/);
        expect(coerceCell({ type: "int" }, 2.5).error).toMatch(/whole/);
    });
    it("required blanks fail, optional blanks are null, defaults apply", () => {
        expect(coerceCell({ type: "text", required: true }, "  ").error).toBe("is required");
        expect(coerceCell({ type: "text" }, null)).toEqual({ value: null });
        expect(coerceCell({ type: "enum", values: ["A", "B"], default: "A" }, "")).toEqual({ value: "A" });
    });
    it("enums are case/space tolerant", () => {
        const c = { type: "enum", values: ["UNDER_MAINTENANCE", "ACTIVE"] };
        expect(coerceCell(c, "under maintenance")).toEqual({ value: "UNDER_MAINTENANCE" });
        expect(coerceCell(c, "nope").error).toMatch(/one of/);
    });
    it("booleans", () => {
        expect(coerceCell({ type: "bool" }, "Yes").value).toBe(true);
        expect(coerceCell({ type: "bool" }, "no").value).toBe(false);
        expect(coerceCell({ type: "bool" }, "maybe").error).toBeTruthy();
    });
    it("numeric text cells (phone, TRN) stay strings", () => {
        expect(coerceCell({ type: "text" }, 501234567)).toEqual({ value: "501234567" });
    });
});

describe("dates", () => {
    it("accepts ISO and day-first, rejects impossible dates", () => {
        expect(toIsoDate("2026-05-01")).toBe("2026-05-01");
        expect(toIsoDate("01/05/2026")).toBe("2026-05-01");
        expect(toIsoDate("2026-02-30")).toBeNull();
        expect(toIsoDate("soon")).toBeNull();
    });
    it("a real Excel date cell round-trips to the same calendar day (run under several TZs in CI/dev)", () => {
        // Serial 46143 == 2026-05-01. SheetJS returns a Date whose local fields are off by seconds
        // in some zones (Asia/Dubai lands on the previous day without the nudge).
        const ws = { A1: { t: "s", v: "D" }, A2: { t: "n", v: 46143, z: "yyyy-mm-dd" }, "!ref": "A1:A2" };
        const buf = XLSX.write({ SheetNames: ["S"], Sheets: { S: ws } }, { type: "buffer", bookType: "xlsx" });
        const back = XLSX.read(buf, { type: "buffer", cellDates: true });
        const [row] = XLSX.utils.sheet_to_json(back.Sheets.S, { raw: true, defval: null });
        expect(row.D).toBeInstanceOf(Date);
        expect(excelDateToIso(row.D)).toBe("2026-05-01");
    });
});

describe("parseRows", () => {
    it("maps headers case-insensitively, ignoring the * marker; skips blank rows; numbers rows like the sheet", () => {
        const { records, errors, ignoredColumns } = parseRows(cols, [
            { "name *": "Cone", "TOTAL QUANTITY": 10, "Cost Per Day *": "2.5", Status: null, Extra: "x" },
            { "name *": null, "TOTAL QUANTITY": null, "Cost Per Day *": null, Status: null, Extra: null },
            { "name *": "Barrier", "TOTAL QUANTITY": 5, "Cost Per Day *": 1, Status: "inactive", Extra: null },
        ]);
        expect(errors).toEqual([]);
        expect(records.map((r) => r.rowNumber)).toEqual([2, 4]);
        expect(records[0].data).toMatchObject({ name: "Cone", totalQuantity: 10, costPerDay: 2.5, status: "ACTIVE" });
        expect(records[1].data.status).toBe("INACTIVE");
        expect(ignoredColumns).toEqual(["Extra"]);
    });
    it("reports per-row/column errors with sheet row numbers", () => {
        const { errors } = parseRows(cols, [{ "Name *": "", "Total Quantity *": -2, "Cost Per Day *": "x" }]);
        expect(errors.map((e) => [e.row, e.column])).toEqual([[2, "Name"], [2, "Total Quantity"], [2, "Cost Per Day"]]);
    });
    it("flags missing required columns", () => {
        const { missingColumns } = parseRows(cols, [{ "Name *": "A" }]);
        expect(missingColumns).toEqual(["Total Quantity", "Cost Per Day"]);
    });
    it("normalizeHeader", () => expect(normalizeHeader("  Total   Quantity * ")).toBe("total quantity"));
});

describe("materials sample + export round trip (through real .xlsx bytes)", () => {
    const importCols = cols.filter((c) => !c.exportOnly);

    it("the sample sheet imports cleanly as-is and has an Instructions sheet", () => {
        const wb = buildWorkbook({
            columns: importCols,
            rows: materials.sampleRows(),
            instructions: buildInstructions({ label: "Materials", columns: importCols, validValues: materials.validValues() }),
        });
        const buf = workbookToBuffer(wb);
        const read = XLSX.read(buf, { type: "buffer" });
        expect(read.SheetNames).toEqual(["Data", "Instructions"]);
        const rows = readBack(buf);
        expect(Object.keys(rows[0])).toEqual(["Name *", "Total Quantity *", "Cost Per Day *", "Status", "Remarks"]);
        const { records, errors, missingColumns } = parseRows(cols, rows);
        expect(errors).toEqual([]);
        expect(missingColumns).toEqual([]);
        expect(records).toHaveLength(2);
        expect(records[0].data).toMatchObject({ name: "Sample Traffic Cone", totalQuantity: 200, costPerDay: 2.5 });
    });

    it("an export (with the extra read-only Code column) re-parses to the same data", () => {
        const exported = [{ code: "MAT-1001", name: "Cone", totalQuantity: 200, costPerDay: 2.5, status: "ACTIVE", remarks: null }];
        const wb = buildWorkbook({ columns: [...materials.exportLeadColumns, ...cols], rows: exported });
        const rows = readBack(workbookToBuffer(wb));
        const { records, errors, ignoredColumns } = parseRows(cols, rows);
        expect(errors).toEqual([]);
        expect(ignoredColumns).toEqual(["Code"]);
        expect(records[0].data).toEqual({ name: "Cone", totalQuantity: 200, costPerDay: 2.5, status: "ACTIVE", remarks: null });
    });

    it("keeps phone-like text (+971, leading zeros) as text cells", () => {
        const c = [{ key: "p", header: "Phone", type: "text" }];
        const rows = readBack(workbookToBuffer(buildWorkbook({ columns: c, rows: [{ p: "+971501234567" }, { p: "0501234567" }] })));
        expect(rows.map((r) => r.Phone)).toEqual(["+971501234567", "0501234567"]);
    });
});
