import { describe, it, expect, vi } from "vitest";
import * as XLSX from "xlsx";

// Entities import the DB layer at module load; nothing here touches it.
vi.mock("@/app/lib/db", () => ({ dbTenant: vi.fn(), withTenantTransaction: vi.fn() }));
vi.mock("@/app/lib/sequential-code", () => ({ reserveSequentialCode: vi.fn() }));
vi.mock("@/app/lib/vehicle-documents-schema", () => ({ ensureVehicleDocumentsSchema: vi.fn() }));
vi.mock("@/app/lib/customer-schema", () => ({ ensureCustomerColumns: vi.fn() }));
vi.mock("@/app/lib/project-schema", () => ({ ensureProjectColumns: vi.fn() }));

const { getEntity } = await import("./registry");
const { parseRows, normalizeHeader } = await import("./core");
const { buildWorkbook, buildInstructions, workbookToBuffer } = await import("./workbook");

const KEYS = ["vehicles", "operators", "materials", "labours", "labour-persons", "detour-services", "customers", "projects"];

const names = (arr) => ({ names: arr, map: new Map(arr.map((n, i) => [n.toLowerCase(), i + 1])) });
const ctxFor = {
    vehicles: () => ({
        types: names(["Excavator", "Truck"]), brands: names(["CAT", "Volvo"]), authorities: names(["Dubai RTA"]),
        models: [{ id: 1, name: "320D", brandId: 1, brandName: "CAT" }, { id: 2, name: "320D", brandId: 2, brandName: "Volvo" }, { id: 3, name: "FH16", brandId: 2, brandName: "Volvo" }],
        rules: { list: [{ id: 7, prefix: "VEH" }], map: new Map([["veh", 7]]) },
    }),
    operators: () => ({ nationalities: names(["Indian"]), licenseTypes: names(["Heavy"]) }),
    materials: () => ({}),
    labours: () => ({}),
    "labour-persons": () => ({ nationalities: names(["Indian"]) }),
    "detour-services": () => ({
        mats: [{ id: 1, code: "MAT-1001", name: "Cone" }], labs: [{ id: 2, code: "LAB-1001", name: "Flagman" }],
        byCode: new Map([["mat-1001", { type: "MATERIAL", id: 1 }], ["lab-1001", { type: "LABOUR", id: 2 }]]),
    }),
    customers: () => ({}),
    projects: () => ({ byName: names(["Acme LLC"]), byCode: names(["CST-1001"]) }),
};

function roundTrip(entity, ctx) {
    const cols = entity.columns.filter((c) => !c.exportOnly);
    const wb = buildWorkbook({
        columns: cols, rows: entity.sampleRows(ctx),
        instructions: buildInstructions({ label: entity.label, columns: cols, notes: entity.notes, validValues: entity.validValues(ctx) }),
    });
    const read = XLSX.read(workbookToBuffer(wb), { type: "buffer", cellDates: true });
    expect(read.SheetNames).toEqual(["Data", "Instructions"]);
    return XLSX.utils.sheet_to_json(read.Sheets.Data, { raw: true, defval: null });
}

describe.each(KEYS)("%s import config", (k) => {
    const entity = getEntity(k);

    it("is registered with permission + activity metadata", () => {
        expect(entity.module).toBeTruthy();
        expect(["Add", "Edit"]).toContain(entity.createAction);
        expect(entity.activityType).toBeTruthy();
        expect(typeof entity.insert).toBe("function");
    });

    it("has unique keys/headers and well-formed columns", () => {
        const keys = entity.columns.map((c) => c.key);
        const headers = entity.columns.map((c) => normalizeHeader(c.header));
        expect(new Set(keys).size).toBe(keys.length);
        expect(new Set(headers).size).toBe(headers.length);
        for (const c of entity.columns) {
            if (c.type === "enum") expect(c.values.length).toBeGreaterThan(0);
            if (c.default !== undefined && c.type === "enum") expect(c.values).toContain(c.default);
        }
    });

    it("its sample sheet parses with no errors and resolves against lookups", () => {
        const ctx = ctxFor[k]();
        const rows = roundTrip(entity, ctx);
        const { records, errors, missingColumns } = parseRows(entity.columns, rows);
        expect(missingColumns).toEqual([]);
        expect(errors).toEqual([]);
        expect(records.length).toBeGreaterThanOrEqual(2);
        for (const rec of records) {
            const rowErrors = [];
            entity.resolve(rec.data, ctx, rowErrors);
            expect(rowErrors).toEqual([]);
        }
    });
});

describe("vehicles resolve", () => {
    const v = getEntity("vehicles");
    const base = () => ({ vehicleType: "Truck", manufacturingYear: 2020 });
    it("resolves a model within its brand and infers brand from a unique model", () => {
        const ctx = ctxFor.vehicles();
        const a = { ...base(), brand: "Volvo", model: "320D" }; const ea = [];
        v.resolve(a, ctx, ea);
        expect(ea).toEqual([]); expect(a.modelId).toBe(2); expect(a.brandId).toBe(2);
        const b = { ...base(), model: "FH16" }; const eb = [];
        v.resolve(b, ctx, eb);
        expect(eb).toEqual([]); expect(b.brandId).toBe(2);
    });
    it("rejects ambiguous / unknown / mismatched values", () => {
        const ctx = ctxFor.vehicles();
        const amb = { ...base(), model: "320D" }; const e1 = [];
        v.resolve(amb, ctx, e1);
        expect(e1[0].message).toMatch(/several brands/);
        const wrong = { ...base(), brand: "CAT", model: "FH16" }; const e2 = [];
        v.resolve(wrong, ctx, e2);
        expect(e2[0].message).toMatch(/not found for brand/);
        const bad = { vehicleType: "Spaceship", brand: "Acme", registrationDate: "2026-05-02", registrationExpiry: "2026-05-01", thirdPartyEmail: "nope" };
        const e3 = [];
        v.resolve(bad, ctx, e3);
        expect(e3.map((e) => e.column)).toEqual(["Vehicle Type", "Brand", "Third Party Email", "Registration Expiry"]);
    });
    it("uses the only prefix rule by default, but requires one when several exist", () => {
        const ctx = ctxFor.vehicles();
        const a = base(); v.resolve(a, ctx, []);
        expect(a.prefixRuleId).toBe(7);
        const many = { ...ctx, rules: { list: [{ id: 1, prefix: "A" }, { id: 2, prefix: "B" }], map: new Map([["a", 1], ["b", 2]]) } };
        const m = base(); const em = [];
        v.resolve(m, many, em);
        expect(em[0]).toMatchObject({ column: "Code Prefix" });
        expect(em[0].message).toMatch(/2 prefixes/);
        const ok = { ...base(), codePrefix: "b" }; const eo = [];
        v.resolve(ok, many, eo);
        expect(eo).toEqual([]); expect(ok.prefixRuleId).toBe(2);
        const b = { ...base(), codePrefix: "XXX" }; const e = [];
        v.resolve(b, ctx, e);
        expect(e[0].column).toBe("Code Prefix");
    });
});

describe("detour requirements", () => {
    const d = getEntity("detour-services");
    const run = (text) => { const rec = { requirements: text }; const errors = []; d.resolve(rec, ctxFor["detour-services"](), errors); return { rec, errors }; };
    it("parses CODE:qty lists (semicolons or newlines, case-insensitive)", () => {
        const { rec, errors } = run("mat-1001:20; LAB-1001 = 2.5");
        expect(errors).toEqual([]);
        expect(rec.requirementRows).toEqual([
            { resourceType: "MATERIAL", resourceId: 1, quantity: 20 },
            { resourceType: "LABOUR", resourceId: 2, quantity: 2.5 },
        ]);
    });
    it("reports bad format, unknown code, zero quantity, duplicates", () => {
        expect(run("MAT-1001").errors[0].message).toMatch(/CODE:quantity/);
        expect(run("NOPE-1:2").errors[0].message).toMatch(/not an existing/);
        expect(run("MAT-1001:0").errors[0].message).toMatch(/at least 0.01/);
        expect(run("MAT-1001:1; mat-1001:2").errors[0].message).toMatch(/twice/);
    });
});

describe("cross-field rules", () => {
    it("customers: contact details need a contact name; emails validated", () => {
        const c = getEntity("customers"); const e = [];
        c.resolve({ companyName: "X", email: "bad", contactPhone: "5", contactEmail: "worse" }, {}, e);
        expect(e.map((x) => x.column)).toEqual(["Email", "Contact Name", "Contact Email"]);
    });
    it("projects: customer matched by name or code, else error; unique key is per customer", () => {
        const p = getEntity("projects"); const ctx = ctxFor.projects();
        const a = { customer: "ACME llc", name: "P1" }; const e1 = [];
        p.resolve(a, ctx, e1); expect(a.customerId).toBe(1); expect(e1).toEqual([]);
        const b = { customer: "cst-1001", name: "P1" }; p.resolve(b, ctx, []); expect(b.customerId).toBe(1);
        const c = { customer: "Nobody", name: "P1" }; const e2 = [];
        p.resolve(c, ctx, e2); expect(e2[0].message).toMatch(/not found/);
        expect(p.uniqueKeys[0].get(c)).toBeNull();
        expect(p.uniqueKeys[0].get(a)).toBe("1|P1");
    });
    it("operators: nationality / license type must exist", () => {
        const o = getEntity("operators"); const e = [];
        o.resolve({ nationality: "Martian", licenseType: "Heavy" }, ctxFor.operators(), e);
        expect(e).toHaveLength(1); expect(e[0].column).toBe("Nationality");
    });
});

describe("dateOut (export dates)", () => {
    it("keeps the calendar day for both storage patterns, in any server timezone", async () => {
        const { dateOut } = await import("./lookups");
        // local midnight (rows stored while the host was on another zone / typed in SQL)
        expect(dateOut(new Date(2026, 11, 31, 0, 0, 0))).toBe("2026-12-31");
        // what the POST routes store on a UTC+4 host is 04:00 local; still the same day
        expect(dateOut(new Date(2026, 11, 31, 4, 0, 0))).toBe("2026-12-31");
        expect(dateOut(null)).toBe("");
        expect(dateOut("garbage")).toBe("");
    });
});
