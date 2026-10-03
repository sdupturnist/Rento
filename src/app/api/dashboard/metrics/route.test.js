import { describe, it, expect, vi, beforeEach } from "vitest";

const dbTenant = vi.fn();
vi.mock("@/app/lib/auth", () => ({ getSession: vi.fn().mockResolvedValue({ userId: 1 }) }));
vi.mock("@/app/lib/permissions", () => ({ verifySessionPermission: vi.fn().mockResolvedValue(true) }));
vi.mock("@/app/lib/db", () => ({ dbTenant }));

const { GET } = await import("./route");

const vehicleRow = (id, over = {}) => ({ id, vehicleCode: `V${id}`, status: "ACTIVE", registrationExpiry: null, vehicleTypeName: "Truck", blockId: null, startDate: null, endDate: null, ...over });

beforeEach(() => {
    dbTenant.mockReset();
    dbTenant.mockImplementation(async (sql) => {
        if (/FROM `vehicles` v\s+LEFT JOIN `vehicle_types`/.test(sql)) {
            // 60 idle vehicles (no block) plus one busy vehicle with a current block, last by id
            const rows = Array.from({ length: 60 }, (_, i) => vehicleRow(i + 1));
            const now = new Date();
            rows.push(vehicleRow(61, { blockId: 9, startDate: new Date(now.getTime() - 864e5), endDate: new Date(now.getTime() + 5 * 864e5), customerName: "Acme", projectName: "P" }));
            rows.push(vehicleRow(62, { registrationExpiry: new Date(now.getTime() - 864e5 * 30) }));
            return [rows];
        }
        return [[{ cnt: 3, total: 0 }]];
    });
});

describe("dashboard metrics (audit #17)", () => {
    it("vehicle snapshot query has no LIMIT 50 (busy vehicles were hidden behind idle ones)", async () => {
        const res = await GET();
        const body = await res.json();
        const vehiclesSql = dbTenant.mock.calls.map(([sql]) => sql).find((sql) => /FROM `vehicles` v\s+LEFT JOIN `vehicle_types`/.test(sql));
        expect(vehiclesSql).not.toMatch(/LIMIT 50\b/);
        expect(body.data.snapshot).toHaveLength(62);
        expect(body.data.snapshot.find((v) => v.id === 61).assignment).toMatchObject({ customerName: "Acme" });
    });

    it("an expired registration shows as EXPIRED_REGISTRATION (like the vehicles list)", async () => {
        const body = await (await GET()).json();
        expect(body.data.snapshot.find((v) => v.id === 62).status).toBe("EXPIRED_REGISTRATION");
        expect(body.data.snapshot.find((v) => v.id === 1).status).toBe("ACTIVE");
    });

    it("available-vehicles count excludes expired registrations (now a SQL condition + extra param)", async () => {
        await GET();
        const call = dbTenant.mock.calls.find(([sql]) => /v\.status = 'ACTIVE'/.test(sql) && /COUNT\(\*\)/.test(sql));
        expect(call[0]).toMatch(/v\.registrationExpiry IS NULL OR v\.registrationExpiry >= \?/);
        expect(call[1]).toHaveLength(3);
    });

    it("revenue excludes DRAFT as well as CANCELLED invoices", async () => {
        await GET();
        const revenueSqls = dbTenant.mock.calls.map(([sql]) => sql).filter((sql) => /grandTotal/.test(sql));
        expect(revenueSqls).toHaveLength(2);
        for (const sql of revenueSqls) expect(sql).toMatch(/status NOT IN \('DRAFT', 'CANCELLED'\)/);
    });
});
