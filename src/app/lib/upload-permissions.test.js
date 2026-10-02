import { describe, it, expect, vi } from "vitest";

vi.mock("@/app/lib/permissions", () => ({ verifySessionPermission: vi.fn() }));

import { requiredPermissionsForFolder, canUseUploadFolder } from "./upload-permissions";

const grants = (set) => vi.fn(async (_s, m, a) => set.includes(`${m}:${a}`));

describe("requiredPermissionsForFolder", () => {
    it("maps real folder names to modules", () => {
        expect(requiredPermissionsForFolder("vehicle/12/attachments").module).toBe("Vehicles");
        expect(requiredPermissionsForFolder("operator/3/attachments").module).toBe("Operators");
        expect(requiredPermissionsForFolder("customer/3/attachments").module).toBe("Customers");
        expect(requiredPermissionsForFolder("project/3/lpo").module).toBe("Projects");
        expect(requiredPermissionsForFolder("assignment/3/attachments").module).toBe("Assignment");
        expect(requiredPermissionsForFolder("invoice/3/signed").module).toBe("Invoices");
        expect(requiredPermissionsForFolder("expense/3/attachments").module).toBe("Expenses");
        expect(requiredPermissionsForFolder("labour/3/attachments").module).toBe("Labours");
        expect(requiredPermissionsForFolder("timesheet/3/signed").module).toBe("Timesheet");
    });
    it("unknown / protected folders need Settings:Edit", () => {
        expect(requiredPermissionsForFolder("branding")).toEqual({ module: "Settings", actions: ["Edit"] });
        expect(requiredPermissionsForFolder("weird/x")).toEqual({ module: "Settings", actions: ["Edit"] });
        expect(requiredPermissionsForFolder("")).toEqual({ module: "Settings", actions: ["Edit"] });
    });
    it("user/profile avatar needs only a session", () => {
        expect(requiredPermissionsForFolder("user/profile")).toBeNull();
    });
});

describe("canUseUploadFolder", () => {
    it("allows Add or Edit on the mapped module", async () => {
        expect(await canUseUploadFolder({}, "vehicle/1/attachments", grants(["Vehicles:Edit"]))).toBe(true);
        expect(await canUseUploadFolder({}, "vehicle/1/attachments", grants(["Vehicles:Add"]))).toBe(true);
    });
    it("denies view-only and other modules", async () => {
        expect(await canUseUploadFolder({}, "vehicle/1/attachments", grants(["Vehicles:View"]))).toBe(false);
        expect(await canUseUploadFolder({}, "vehicle/1/attachments", grants(["Operators:Edit"]))).toBe(false);
    });
    it("expenses accept the route's Create action", async () => {
        expect(await canUseUploadFolder({}, "expense/1/attachments", grants(["Expenses:Create"]))).toBe(true);
    });
    it("branding requires Settings:Edit", async () => {
        expect(await canUseUploadFolder({}, "branding", grants(["Vehicles:Edit"]))).toBe(false);
        expect(await canUseUploadFolder({}, "branding", grants(["Settings:Edit"]))).toBe(true);
    });
    it("user avatar is allowed with no module grant", async () => {
        expect(await canUseUploadFolder({}, "user/profile", grants([]))).toBe(true);
    });
});
