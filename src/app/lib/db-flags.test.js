import { describe, it, expect } from "vitest";
import { isFlagOff } from "./db-flags";

describe("isFlagOff (default-ON TINYINT flags)", () => {
    it("treats stored 0 / false / '0' / 'false' as off", () => {
        for (const v of [0, false, "0", "false", " FALSE "]) expect(isFlagOff(v)).toBe(true);
    });
    it("keeps the default (on) for 1 / true / missing / null", () => {
        for (const v of [1, true, "1", "true", undefined, null, ""]) expect(isFlagOff(v)).toBe(false);
    });
    it("matches the old behaviour for the settings row being absent", () => {
        const row = undefined;
        expect(isFlagOff(row?.lockTimesheetOnCreate)).toBe(false);
        expect(isFlagOff(({})?.allowRegenerationBeforeInvoice)).toBe(false);
    });
});
