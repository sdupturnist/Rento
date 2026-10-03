import { describe, it, expect, vi } from "vitest";
import { z } from "zod";

vi.mock("@/app/lib/db", () => ({ getTenantPool: () => ({}) }));
vi.mock("@/app/lib/file-storage", () => ({ isSafeUploadUrl: () => true }));

import { LEN, MAX_MONEY, maxText, requiredText, moneyNumber, dateRangeError, endsBeforeStartDay, maintenanceInputError, expenseInputError } from "./field-limits";
import { customerUpdateSchema } from "./customer-schema";

describe("text / money schemas", () => {
    it("accepts exactly the column length, rejects one more (characters, not UTF-16 units)", () => {
        const s = maxText(LEN.varchar, "Name");
        expect(s.safeParse("a".repeat(191)).success).toBe(true);
        expect(s.safeParse("a".repeat(192)).success).toBe(false);
        expect(s.safeParse("😀".repeat(191)).success).toBe(true); // 191 characters, 382 UTF-16 units
        expect(s.safeParse("a".repeat(192)).error.issues[0].message).toBe("Name must be at most 191 characters");
    });
    it("requiredText keeps the old min(1)", () => {
        expect(requiredText(191, "Name").safeParse("").success).toBe(false);
        expect(requiredText(191, "Name").safeParse("x").success).toBe(true);
    });
    it("money stays within DECIMAL(10,2)", () => {
        const m = moneyNumber("Rate");
        expect(m.safeParse(0).success).toBe(true);
        expect(m.safeParse(MAX_MONEY).success).toBe(true);
        expect(m.safeParse(MAX_MONEY + 1).success).toBe(false);
        expect(m.safeParse(-1).success).toBe(false);
    });
    it("optional / nullable chaining still works", () => {
        const s = z.object({ a: maxText(5).optional().nullable() });
        expect(s.safeParse({}).success).toBe(true);
        expect(s.safeParse({ a: null }).success).toBe(true);
    });
});

describe("date ranges", () => {
    it("same day, open-ended and date-only vs timed start are allowed", () => {
        expect(dateRangeError("2026-10-05", "2026-10-05")).toBeNull();
        expect(dateRangeError("2026-10-05", null)).toBeNull();
        expect(dateRangeError("2026-10-05T15:00:00.000Z", "2026-10-05")).toBeNull();
        expect(dateRangeError(undefined, "2026-10-05")).toBeNull();
    });
    it("rejects reversed ranges and invalid dates", () => {
        expect(dateRangeError("2026-10-05", "2026-10-04")).toMatch(/End date cannot be before start date/);
        expect(dateRangeError("nope", "2026-10-04")).toMatch(/not a valid date/);
    });
    it("endsBeforeStartDay only rejects an earlier calendar day", () => {
        const d = (s) => new Date(s);
        expect(endsBeforeStartDay(d("2026-10-05T10:00:00Z"), d("2026-10-05T00:00:00Z"))).toBe(false);
        expect(endsBeforeStartDay(d("2026-10-05"), d("2026-10-04"))).toBe(true);
        expect(endsBeforeStartDay(d("2026-10-05"), new Date("x"))).toBe(false);
        expect(endsBeforeStartDay("2026-10-05", "2026-10-04")).toBe(false);
    });
});

describe("maintenance / expense input checks", () => {
    it("only complains about what is wrong", () => {
        expect(maintenanceInputError({ startDate: "2026-10-05", endDate: "2026-10-05", amount: 100 })).toBeNull();
        expect(maintenanceInputError({ startDate: "2026-10-05", endDate: "2026-10-01" })).toMatch(/cannot be before/);
        expect(maintenanceInputError({ amount: 1e12 })).toMatch(/Amount must be at most/);
        expect(maintenanceInputError({ amount: null, description: undefined })).toBeNull();
        expect(expenseInputError({ amount: 50, description: "x", attachmentUrl: "/api/uploads/a.pdf" })).toBeNull();
        expect(expenseInputError({ amount: 1e9 })).toMatch(/Amount must be at most/);
        expect(expenseInputError({ attachmentUrl: "a".repeat(192) })).toMatch(/Attachment URL/);
    });
});

describe("customerUpdateSchema limits", () => {
    it("accepts a normal partial update and rejects over-long fields with field-level paths", () => {
        expect(customerUpdateSchema.safeParse({ companyName: "ACME", email: "", trn: null }).success).toBe(true);
        const r = customerUpdateSchema.safeParse({ trn: "1".repeat(256), phoneCountryCode: "+".repeat(11) });
        expect(r.success).toBe(false);
        expect(r.error.issues.map((i) => i.path[0]).sort()).toEqual(["phoneCountryCode", "trn"]);
    });
});
