import { describe, it, expect } from "vitest";
import {
    normalizeDupKey, findDuplicateByKey, isDupEntryError,
    assignmentBlocksSignature, assertNoRecentDuplicateAssignment,
    isRegistrationExpired, assertVehiclesRegistrationValid, buildReopenValidationBlocks,
} from "./duplicate-guards";

describe("normalizeDupKey / findDuplicateByKey (#28)", () => {
    it("ignores case, spaces and Arabic/Persian digits", () => {
        expect(normalizeDupKey(" k t c ")).toBe("KTC");
        expect(normalizeDupKey("DXB A 12345")).toBe(normalizeDupKey("dxb a12345"));
        expect(normalizeDupKey("DXB ١٢٣٤٥")).toBe("DXB12345");
        expect(normalizeDupKey("A ۱۲۳")).toBe("A123");
        expect(normalizeDupKey("DXB A​123")).toBe("DXBA123");
    });
    it("keeps punctuation significant and treats blank as no key", () => {
        expect(normalizeDupKey("A-123")).not.toBe(normalizeDupKey("A123"));
        expect(normalizeDupKey(null)).toBe("");
        expect(normalizeDupKey("   ")).toBe("");
    });
    const rows = [{ id: 1, regNo: "DXB A 123", vehicleCode: "V-1" }, { id: 2, regNo: "SHJ 9", vehicleCode: "V-2" }, { id: 3, regNo: null }];
    it("finds a normalised duplicate and honours excludeId", () => {
        expect(findDuplicateByKey(rows, "regNo", "dxb a123")?.id).toBe(1);
        expect(findDuplicateByKey(rows, "regNo", "dxb a123", 1)).toBeNull();
        expect(findDuplicateByKey(rows, "regNo", "NEW 1")).toBeNull();
        expect(findDuplicateByKey(rows, "regNo", "")).toBeNull();
    });
    it("recognises mysql duplicate-key errors", () => {
        expect(isDupEntryError({ code: "ER_DUP_ENTRY" })).toBe(true);
        expect(isDupEntryError({ errno: 1062 })).toBe(true);
        expect(isDupEntryError(new Error("x"))).toBe(false);
        expect(isDupEntryError(null)).toBe(false);
    });
});

describe("assignmentBlocksSignature (#31)", () => {
    const payload = [
        { blockType: "VEHICLE", vehicleId: 5, withOperator: true, operatorId: 9, startDate: new Date(2026, 6, 1), endDate: new Date(2026, 6, 5) },
        { blockType: "MATERIAL", materialId: 3, quantity: 10, startDate: new Date(2026, 6, 1), endDate: new Date(2026, 6, 5) },
    ];
    const dbRows = [
        { id: 11, blockType: "MATERIAL", materialId: 3, vehicleId: null, operatorId: null, withOperator: 0, startDate: new Date(2026, 6, 1, 12), endDate: new Date(2026, 6, 5), detourBlockId: null },
        { id: 10, blockType: "VEHICLE", vehicleId: 5, operatorId: 9, withOperator: 1, startDate: new Date(2026, 6, 1), endDate: new Date(2026, 6, 5), detourBlockId: null },
    ];
    it("matches payload and stored rows regardless of order / time of day", () => {
        expect(assignmentBlocksSignature(payload)).toBe(assignmentBlocksSignature(dbRows));
    });
    it("ignores a stale operatorId on a vehicle block without operator", () => {
        const a = [{ blockType: "VEHICLE", vehicleId: 5, withOperator: false, operatorId: 9, startDate: "2026-07-01", endDate: "2026-07-05" }];
        const b = [{ blockType: "VEHICLE", vehicleId: 5, withOperator: false, operatorId: null, startDate: "2026-07-01", endDate: "2026-07-05" }];
        expect(assignmentBlocksSignature(a)).toBe(assignmentBlocksSignature(b));
    });
    it("differs for another resource or other dates", () => {
        const other = [{ ...payload[0], vehicleId: 6 }, payload[1]];
        const later = [{ ...payload[0], endDate: new Date(2026, 6, 6) }, payload[1]];
        expect(assignmentBlocksSignature(other)).not.toBe(assignmentBlocksSignature(payload));
        expect(assignmentBlocksSignature(later)).not.toBe(assignmentBlocksSignature(payload));
    });
    it("nests detour children for both shapes", () => {
        const p = [{ blockType: "DETOUR", detourTemplateId: 2, startDate: "2026-07-01", endDate: "2026-07-02", detourChildren: [{ blockType: "VEHICLE", vehicleId: 5 }, { blockType: "OPERATOR", operatorId: 8 }] }];
        const d = [
            { id: 1, blockType: "DETOUR", detourTemplateId: 2, startDate: "2026-07-01", endDate: "2026-07-02", detourBlockId: null },
            { id: 2, blockType: "OPERATOR", operatorId: 8, startDate: "2026-07-01", endDate: "2026-07-02", detourBlockId: 1 },
            { id: 3, blockType: "VEHICLE", vehicleId: 5, startDate: "2026-07-01", endDate: "2026-07-02", detourBlockId: 1 },
        ];
        // DB child rows carry the parent's dates, payload children carry none - must still match
        expect(assignmentBlocksSignature(p)).toBe(assignmentBlocksSignature(d));
    });
});

describe("assertNoRecentDuplicateAssignment (#31)", () => {
    const parsed = {
        isInternal: false, customerId: 1, projectId: 2, billingCycle: "DAILY", status: "ACTIVE",
        startDate: new Date(2026, 6, 1), endDate: new Date(2026, 6, 5),
        blocks: [{ blockType: "MATERIAL", materialId: 3, quantity: 10, startDate: new Date(2026, 6, 1), endDate: new Date(2026, 6, 5) }],
    };
    const fakeTx = (recent, blocks) => ({
        execute: async (sql) => (/FROM `assignments`/.test(sql) ? [recent] : [blocks]),
    });
    const sameBlocks = [{ id: 1, blockType: "MATERIAL", materialId: 3, startDate: new Date(2026, 6, 1), endDate: new Date(2026, 6, 5), detourBlockId: null }];
    it("does nothing when no recent matching assignment exists", async () => {
        await expect(assertNoRecentDuplicateAssignment(fakeTx([], []), parsed)).resolves.toBeUndefined();
    });
    it("409s on an identical recent assignment and names it", async () => {
        await expect(assertNoRecentDuplicateAssignment(fakeTx([{ id: 7, assignmentCode: "ASG-1007" }], sameBlocks), parsed))
            .rejects.toMatchObject({ status: 409, message: expect.stringContaining("ASG-1007") });
    });
    it("lets a recent assignment with different resources through", async () => {
        const diff = [{ ...sameBlocks[0], materialId: 4 }];
        await expect(assertNoRecentDuplicateAssignment(fakeTx([{ id: 7, assignmentCode: "ASG-1007" }], diff), parsed)).resolves.toBeUndefined();
    });
});

describe("expired vehicle registration (#27)", () => {
    const now = new Date(2026, 9, 3, 10, 0, 0);
    it("mirrors the vehicle list rule: expiry strictly before now", () => {
        expect(isRegistrationExpired(null, now)).toBe(false);
        expect(isRegistrationExpired(new Date(2026, 9, 2), now)).toBe(true);
        expect(isRegistrationExpired(new Date(2026, 9, 4), now)).toBe(false);
    });
    const ex = (rows) => ({ execute: async () => [rows] });
    it("rejects an expired vehicle with its code and plate", async () => {
        await expect(assertVehiclesRegistrationValid(ex([{ id: 1, vehicleCode: "V-1", regNo: "DXB 1", registrationExpiry: new Date(2026, 0, 1) }]), [1], now))
            .rejects.toMatchObject({ status: 409, message: expect.stringContaining("V-1 (DXB 1)") });
    });
    it("passes valid, no-expiry and empty lists without querying", async () => {
        await expect(assertVehiclesRegistrationValid(ex([{ id: 1, vehicleCode: "V-1", registrationExpiry: new Date(2027, 0, 1) }, { id: 2, vehicleCode: "V-2", registrationExpiry: null }]), [1, 2], now)).resolves.toBeUndefined();
        const never = { execute: async () => { throw new Error("should not query"); } };
        await expect(assertVehiclesRegistrationValid(never, [], now)).resolves.toBeUndefined();
        await expect(assertVehiclesRegistrationValid(never, [null, undefined], now)).resolves.toBeUndefined();
    });
});

describe("buildReopenValidationBlocks (#21)", () => {
    it("keeps STOPPED, turns everything else (even COMPLETED) live, nests detour children", () => {
        const rows = [
            { id: 1, blockType: "VEHICLE", vehicleId: 5, status: "COMPLETED", withOperator: 1, operatorId: null, includeWeekendsForAutoLogs: 1, isTimedShift: 0 },
            { id: 2, blockType: "VEHICLE", vehicleId: 6, status: "STOPPED", withOperator: 0 },
            { id: 3, blockType: "DETOUR", status: "ACTIVE" },
            { id: 4, blockType: "VEHICLE", vehicleId: 7, status: "ACTIVE", detourBlockId: 3 },
            { id: 5, blockType: "DETOUR", status: "ACTIVE" }, // no children -> skipped
        ];
        const out = buildReopenValidationBlocks(rows);
        expect(out.map(b => b.id)).toEqual([1, 2, 3]);
        expect(out[0].status).toBe("ACTIVE");
        expect(out[0].withOperator).toBe(false); // legacy withOperator without operatorId must not 400
        expect(out[0].includeWeekendsForAutoLogs).toBe(true);
        expect(out[1].status).toBe("STOPPED");
        expect(out[2].detourChildren.map(c => c.id)).toEqual([4]);
    });
});
