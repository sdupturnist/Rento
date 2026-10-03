import { describe, it, expect, vi } from "vitest";

vi.mock("@/app/lib/permissions", () => ({ verifySessionPermission: vi.fn() }));
vi.mock("@/app/lib/api-keys", () => ({
    apiSessionHasScope: (s, m, a) => (s.apiKeyScopes || []).some((x) => x.module === m && x.action === a),
}));

import { canReadSettings, SETTINGS_READ_CONSUMERS } from "./settings-read-access";

const rolePerms = (list) =>
    vi.fn(async (sql, params) => {
        // params = [roleId, module, ...actions, module, ...actions]
        const granted = new Set(list);
        let i = 1;
        while (i < params.length) {
            const mod = params[i++];
            while (i < params.length && !(params[i] in SETTINGS_READ_CONSUMERS_MODULES)) {
                if (granted.has(`${mod}:${params[i]}`)) return [[{ ok: 1 }]];
                i++;
            }
        }
        return [[]];
    });
const SETTINGS_READ_CONSUMERS_MODULES = Object.fromEntries(
    Object.values(SETTINGS_READ_CONSUMERS).flat().map((c) => [c.module, true])
);

describe("canReadSettings", () => {
    it("rejects a missing session", async () => {
        expect(await canReadSettings(null, "invoice", { verify: vi.fn() })).toBe(false);
    });
    it("Settings:View (or Super Admin through verify) always passes", async () => {
        const verify = vi.fn(async (_s, m, a) => m === "Settings" && a === "View");
        expect(await canReadSettings({ roleId: 1 }, "company", { verify, query: vi.fn() })).toBe(true);
    });
    it("an Invoices user can read invoice + company settings without Settings:View", async () => {
        const verify = vi.fn().mockResolvedValue(false);
        const query = rolePerms(["Invoices:Add"]);
        expect(await canReadSettings({ roleId: 5 }, "invoice", { verify, query })).toBe(true);
        expect(await canReadSettings({ roleId: 5 }, "company", { verify, query })).toBe(true);
    });
    it("an Invoices-only user still cannot read quote / assignment / timesheet settings", async () => {
        const verify = vi.fn().mockResolvedValue(false);
        const query = rolePerms(["Invoices:View"]);
        expect(await canReadSettings({ roleId: 5 }, "quote", { verify, query })).toBe(false);
        expect(await canReadSettings({ roleId: 5 }, "assignment", { verify, query })).toBe(false);
        expect(await canReadSettings({ roleId: 5 }, "timesheet", { verify, query })).toBe(false);
    });
    it("matches each consuming module (quote, assignment incl. legacy List View, timesheet)", async () => {
        const verify = vi.fn().mockResolvedValue(false);
        expect(await canReadSettings({ roleId: 1 }, "quote", { verify, query: rolePerms(["Quotes:Edit"]) })).toBe(true);
        expect(await canReadSettings({ roleId: 1 }, "assignment", { verify, query: rolePerms(["Assignment:List View"]) })).toBe(true);
        expect(await canReadSettings({ roleId: 1 }, "timesheet", { verify, query: rolePerms(["Timesheet:Generate"]) })).toBe(true);
    });
    it("a role with no related permission is refused, and a DB error fails closed", async () => {
        const verify = vi.fn().mockResolvedValue(false);
        expect(await canReadSettings({ roleId: 1 }, "company", { verify, query: rolePerms([]) })).toBe(false);
        expect(await canReadSettings({ roleId: 1 }, "company", { verify, query: vi.fn().mockRejectedValue(new Error("db")) })).toBe(false);
    });
    it("API keys need a scope on the consuming module", async () => {
        const verify = vi.fn().mockResolvedValue(false);
        expect(await canReadSettings({ isApi: true, apiKeyScopes: [{ module: "Invoices", action: "View" }] }, "invoice", { verify })).toBe(true);
        expect(await canReadSettings({ isApi: true, apiKeyScopes: [{ module: "Vehicles", action: "View" }] }, "invoice", { verify })).toBe(false);
    });
});
