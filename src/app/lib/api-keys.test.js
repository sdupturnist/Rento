import { describe, it, expect, vi } from "vitest";
vi.mock("@/app/lib/db", () => ({ dbTenant: vi.fn(), dbQuery: {} }));
import { apiSessionHasScope } from "./api-keys";

describe("apiSessionHasScope", () => {
    const s = (scopes) => ({ isApi: true, apiKeyScopes: scopes });
    it("exact match only for ordinary modules", () => {
        expect(apiSessionHasScope(s([{ module: "Vehicles", action: "View" }]), "Vehicles", "View")).toBe(true);
        expect(apiSessionHasScope(s([{ module: "Vehicles", action: "View" }]), "Vehicles", "Edit")).toBe(false);
    });
    it("Assignment View scope satisfies the legacy 'List View' checks (key could never be granted it)", () => {
        expect(apiSessionHasScope(s([{ module: "Assignment", action: "View" }]), "Assignment", "List View")).toBe(true);
        expect(apiSessionHasScope(s([{ module: "Assignment", action: "List View" }]), "Assignment", "View")).toBe(true);
        expect(apiSessionHasScope(s([{ module: "Assignment", action: "Edit" }]), "Assignment", "List View")).toBe(false);
    });
    it("non-API sessions never match", () => {
        expect(apiSessionHasScope({ roleId: 1 }, "Vehicles", "View")).toBe(false);
    });
});
