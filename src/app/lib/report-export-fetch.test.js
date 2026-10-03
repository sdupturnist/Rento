import { describe, it, expect } from "vitest";
import { fetchAllReportRows } from "./report-export-fetch";

// Fake paginated endpoint: `total` rows, honouring page/perPage with an optional server-side cap.
function fakeEndpoint(total, { cap = Infinity } = {}) {
    const calls = [];
    const fetchImpl = async (url) => {
        const u = new URL(url, "http://x");
        const page = Number(u.searchParams.get("page"));
        const perPage = Math.min(Number(u.searchParams.get("perPage")), cap);
        calls.push({ page, perPage });
        const start = (page - 1) * perPage;
        const rows = Array.from({ length: Math.max(0, Math.min(perPage, total - start)) }, (_, i) => ({ id: start + i + 1 }));
        return { ok: true, json: async () => ({ items: rows, total }) };
    };
    return { fetchImpl, calls };
}
const build = (p, pp) => `/api/reports/x?status=ACTIVE&page=${p}&perPage=${pp}`;

describe("fetchAllReportRows (audit #19: exports contain all filtered rows, not the visible page)", () => {
    it("collects every row across pages (250 rows, was 50 visible)", async () => {
        const { fetchImpl, calls } = fakeEndpoint(250);
        const r = await fetchAllReportRows(build, "items", { fetchImpl });
        expect(r.rows).toHaveLength(250);
        expect(r.rows[0].id).toBe(1);
        expect(r.rows[249].id).toBe(250);
        expect(new Set(r.rows.map((x) => x.id)).size).toBe(250);
        expect(r.total).toBe(250);
        expect(r.truncated).toBe(false);
        expect(calls).toHaveLength(3);
    });
    it("works when the server caps the page size below what was asked", async () => {
        const { fetchImpl } = fakeEndpoint(230, { cap: 50 });
        const r = await fetchAllReportRows(build, "items", { fetchImpl });
        expect(r.rows).toHaveLength(230);
        expect(new Set(r.rows.map((x) => x.id)).size).toBe(230);
    });
    it("a single short page, and an empty report", async () => {
        expect((await fetchAllReportRows(build, "items", { fetchImpl: fakeEndpoint(7).fetchImpl })).rows).toHaveLength(7);
        const empty = await fetchAllReportRows(build, "items", { fetchImpl: fakeEndpoint(0).fetchImpl });
        expect(empty.rows).toEqual([]);
        expect(empty.truncated).toBe(false);
    });
    it("is bounded by maxRows and reports truncation", async () => {
        const { fetchImpl } = fakeEndpoint(1000);
        const r = await fetchAllReportRows(build, "items", { fetchImpl, maxRows: 250 });
        expect(r.rows).toHaveLength(250);
        expect(r.total).toBe(1000);
        expect(r.truncated).toBe(true);
    });
    it("supports a function extractor and surfaces HTTP errors", async () => {
        const { fetchImpl } = fakeEndpoint(3);
        const r = await fetchAllReportRows(build, (j) => j.items, { fetchImpl });
        expect(r.rows).toHaveLength(3);
        await expect(fetchAllReportRows(build, "items", { fetchImpl: async () => ({ ok: false }) })).rejects.toThrow(/export/);
    });
});
