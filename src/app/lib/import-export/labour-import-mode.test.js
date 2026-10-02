import { describe, it, expect, vi, beforeEach } from "vitest";

const dbTenant = vi.fn();
vi.mock("@/app/lib/db", () => ({ dbTenant, withTenantTransaction: vi.fn() }));
const reserveSequentialCode = vi.fn().mockResolvedValue({ code: "LAB-1001" });
vi.mock("@/app/lib/sequential-code", () => ({ reserveSequentialCode }));

const { labours } = await import("./entities/labours");
const { labourPersons } = await import("./entities/labour-persons");

const settingsRow = (labourMode) => dbTenant.mockResolvedValue([[{ labourMode, labourOtEnabled: 1 }]]);

beforeEach(() => { dbTenant.mockReset(); reserveSequentialCode.mockClear(); });

describe("labour import follows the current Labour mode", () => {
    it("person import is blocked with a clear message in QUANTITY mode", async () => {
        settingsRow("QUANTITY");
        expect(await labourPersons.importBlockedReason()).toMatch(/Person mode.*current mode is Quantity.*nothing was imported/s);
    });
    it("person import is allowed in PERSON mode", async () => {
        settingsRow("PERSON");
        expect(await labourPersons.importBlockedReason()).toBeNull();
    });
    it("quantity import is blocked in PERSON mode and allowed in QUANTITY mode", async () => {
        settingsRow("PERSON");
        expect(await labours.importBlockedReason()).toMatch(/Quantity mode.*current mode is Person/s);
        settingsRow("QUANTITY");
        expect(await labours.importBlockedReason()).toBeNull();
    });
    it("a DB error is surfaced, not treated as a mode", async () => {
        dbTenant.mockRejectedValue(new Error("db down"));
        await expect(labourPersons.importBlockedReason()).rejects.toThrow("db down");
    });
});

describe("person import never writes the labour settings mode", () => {
    it("the settings-row create SQL has no labourMode and no PERSON param", async () => {
        const tx = { execute: vi.fn().mockResolvedValue([{ insertId: 7 }]) };
        await labourPersons.insert(tx, { name: "A", status: "ACTIVE", phoneNumber: "1", hourlyRate: 10 });
        const cfg = reserveSequentialCode.mock.calls[0][1];
        expect(cfg.createSql).not.toMatch(/labourMode/);
        expect(cfg.createParams).not.toContain("PERSON");
    });
});

describe("person import rules", () => {
    it("requires a phone and a rate above zero", () => {
        const phone = labourPersons.columns.find((c) => c.key === "phoneNumber");
        const rate = labourPersons.columns.find((c) => c.key === "hourlyRate");
        expect(phone.required).toBe(true);
        expect(rate.min).toBeGreaterThan(0);
    });
    it("duplicate key is name + phone, case-insensitive", async () => {
        const u = labourPersons.uniqueKeys.find((k) => k.column === "Full Name");
        expect(u.get({ name: " Ali ", phoneNumber: "5 " })).toBe("Ali | 5");
        expect(u.get({ name: "Ali" })).toBeNull();
        dbTenant.mockResolvedValue([[{ v: "ALI | 5" }]]);
        const existing = await u.existing();
        expect(existing.has("ali | 5")).toBe(true);
    });
});
