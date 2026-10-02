import { describe, it, expect, vi } from "vitest";

vi.mock("@/app/lib/file-storage", () => ({ isSafeUploadUrl: () => true }));

const { labourPersonSchema, findDuplicateLabourPerson } = await import("./labour-schema");

const valid = { name: "Ali Khan", phoneNumber: "501234567", status: "ACTIVE", hourlyRate: 12 };

describe("labourPersonSchema", () => {
    it("accepts a normal person", () => {
        expect(labourPersonSchema.safeParse(valid).success).toBe(true);
    });
    it("rejects a zero or negative hourly rate", () => {
        expect(labourPersonSchema.safeParse({ ...valid, hourlyRate: 0 }).success).toBe(false);
        expect(labourPersonSchema.safeParse({ ...valid, hourlyRate: -1 }).success).toBe(false);
    });
    it("requires a phone number (same as the form)", () => {
        expect(labourPersonSchema.safeParse({ ...valid, phoneNumber: undefined }).success).toBe(false);
        expect(labourPersonSchema.safeParse({ ...valid, phoneNumber: "  " }).success).toBe(false);
        expect(labourPersonSchema.safeParse({ ...valid, phoneNumber: null }).success).toBe(false);
    });
    it("trims the name and rejects a blank one", () => {
        expect(labourPersonSchema.parse({ ...valid, name: "  Ali Khan " }).name).toBe("Ali Khan");
        expect(labourPersonSchema.safeParse({ ...valid, name: "   " }).success).toBe(false);
    });
});

describe("findDuplicateLabourPerson", () => {
    it("matches on trimmed name + phone among active persons and returns the row", async () => {
        const runner = vi.fn().mockResolvedValue([[{ id: 5, labourType: "Ali Khan" }]]);
        const dupe = await findDuplicateLabourPerson(runner, { name: " ali khan ", phoneNumber: " 501234567 " });
        expect(dupe).toEqual({ id: 5, labourType: "Ali Khan" });
        const [sql, params] = runner.mock.calls[0];
        expect(sql).toContain("labourMode = 'PERSON'");
        expect(sql).toContain("NOT IN ('INACTIVE', 'DISABLED')");
        expect(params).toEqual(["ali khan", "501234567"]);
    });
    it("excludes the record being edited", async () => {
        const runner = vi.fn().mockResolvedValue([[]]);
        expect(await findDuplicateLabourPerson(runner, { name: "A", phoneNumber: "1", excludeId: 9 })).toBeNull();
        const [sql, params] = runner.mock.calls[0];
        expect(sql).toContain("id != ?");
        expect(params).toEqual(["A", "1", 9]);
    });
});
