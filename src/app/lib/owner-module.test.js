import { describe, it, expect, vi, beforeEach } from "vitest";

const dbTenant = vi.fn();
vi.mock("@/app/lib/db", () => ({ dbTenant: (...a) => dbTenant(...a) }));

import { isOwnerModuleEnabled } from "./owner-module";

// ensureOwnerModuleColumn runs once per process: the first call answers the information_schema probe (column present).
beforeEach(() => { dbTenant.mockReset(); });

describe("isOwnerModuleEnabled", () => {
    it("is on only when the single settings row says so; off / missing row / database error all read as off", async () => {
        dbTenant.mockImplementation(async (sql) => (/INFORMATION_SCHEMA/.test(sql) ? [[{ 1: 1 }]] : [[{ ownersEnabled: 1 }]]));
        expect(await isOwnerModuleEnabled()).toBe(true);
        dbTenant.mockImplementation(async (sql) => (/INFORMATION_SCHEMA/.test(sql) ? [[{ 1: 1 }]] : [[{ ownersEnabled: 0 }]]));
        expect(await isOwnerModuleEnabled()).toBe(false);
        dbTenant.mockImplementation(async (sql) => (/INFORMATION_SCHEMA/.test(sql) ? [[{ 1: 1 }]] : [[]]));
        expect(await isOwnerModuleEnabled()).toBe(false);
        dbTenant.mockImplementation(async () => { throw new Error("Table 'third_party_settings' doesn't exist"); });
        expect(await isOwnerModuleEnabled()).toBe(false);
    });
});
