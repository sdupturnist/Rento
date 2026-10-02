import { describe, it, expect, vi } from "vitest";

vi.mock("next/server", () => ({ NextResponse: { json: vi.fn() } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/lib/auth", () => ({ getSession: vi.fn() }));
vi.mock("@/app/lib/permissions", () => ({ verifySessionPermission: vi.fn() }));
vi.mock("@/app/lib/logger", () => ({ logActivity: vi.fn() }));
vi.mock("@/app/lib/db", () => ({ dbTenant: vi.fn(), withTenantTransaction: vi.fn(), getTenantPool: vi.fn() }));
vi.mock("@/app/lib/sequential-code", () => ({ reserveSequentialCode: vi.fn() }));

const { findSampleRowErrors, findDuplicateErrors } = await import("./runner");
const { parseRows } = await import("./core");
const { materials } = await import("./entities/materials");

const toRaw = (rows) => rows.map((r) => ({ "Name *": r.name, "Total Quantity *": r.totalQuantity, "Cost Per Day *": r.costPerDay, Status: r.status, Remarks: r.remarks }));

describe("findSampleRowErrors", () => {
    it("rejects untouched sample rows and accepts edited ones", () => {
        const raw = toRaw([...materials.sampleRows(), { name: "Real Cone", totalQuantity: 10, costPerDay: 1, status: "ACTIVE", remarks: "" }]);
        const { records, errors } = parseRows(materials.columns, raw);
        const out = findSampleRowErrors(materials, {}, records, errors);
        expect(out.map((e) => e.row)).toEqual([2, 3]);
        expect(out[0].message).toMatch(/example row/i);
    });
    it("a sample row with any value changed is not flagged", () => {
        const [first] = materials.sampleRows();
        const { records, errors } = parseRows(materials.columns, toRaw([{ ...first, totalQuantity: 201 }]));
        expect(findSampleRowErrors(materials, {}, records, errors)).toEqual([]);
    });
});

describe("findDuplicateErrors", () => {
    it("flags existing and in-file repeats, skipping rows that already failed", async () => {
        const entity = { uniqueKeys: [{ column: "Name", label: "Material", get: (d) => d.name, existing: async () => new Set(["cone"]) }] };
        const records = [
            { rowNumber: 2, data: { name: "Cone" } },
            { rowNumber: 3, data: { name: "Barrier" } },
            { rowNumber: 4, data: { name: "barrier" } },
            { rowNumber: 5, data: { name: "Cone" } },
        ];
        const out = await findDuplicateErrors(entity, records, [{ row: 5 }]);
        expect(out.map((e) => [e.row, /already exists|repeated/.exec(e.message)[0]])).toEqual([[2, "already exists"], [4, "repeated"]]);
    });
});
