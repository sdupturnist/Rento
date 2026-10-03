import { describe, it, expect } from "vitest";
import { mustChangePasswordAfterAdminReset, callerCanTouchSuperAdminCredentials } from "./user-credential-rules";

describe("mustChangePasswordAfterAdminReset", () => {
    it("forces a change when an admin sets someone else's password", () => {
        expect(mustChangePasswordAfterAdminReset(1, 2)).toBe(true);
        expect(mustChangePasswordAfterAdminReset("1", 2)).toBe(true);
    });
    it("does not force a change when you set your own password", () => {
        expect(mustChangePasswordAfterAdminReset(5, 5)).toBe(false);
        expect(mustChangePasswordAfterAdminReset("5", 5)).toBe(false);
    });
});

describe("callerCanTouchSuperAdminCredentials", () => {
    it("only system roles / the Super Admin role", () => {
        expect(callerCanTouchSuperAdminCredentials({ isSystem: 1, name: "Whatever" })).toBe(true);
        expect(callerCanTouchSuperAdminCredentials({ isSystem: 0, name: "Super Admin" })).toBe(true);
        expect(callerCanTouchSuperAdminCredentials({ isSystem: 0, name: "Manager" })).toBe(false);
        expect(callerCanTouchSuperAdminCredentials(undefined)).toBe(false);
    });
});
