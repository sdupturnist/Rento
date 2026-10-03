import { describe, it, expect, vi, beforeEach } from "vitest";

const calls = [];
let resourceRow = null; // row returned for the resource lookups
let conflictBlocks = []; // rows returned by the vehicle/operator conflict query
vi.mock("@/app/lib/db", () => ({
    dbTenant: vi.fn(async (sql) => {
        calls.push(sql);
        if (/FROM `company_settings`/.test(sql)) return [[{ weekendDays: [] }]];
        if (/SELECT status, (vehicleCode|operatorCode|labourCode)/.test(sql)) return [resourceRow ? [resourceRow] : []];
        if (/SELECT status(, labourMode)? FROM `(vehicles|operators|labours)`/.test(sql)) return [resourceRow ? [{ status: resourceRow.status, labourMode: "PERSON" }] : []];
        if (/FROM `assignment_blocks` b/.test(sql) && /b\.(vehicleId|operatorId) = \?/.test(sql)) return [conflictBlocks];
        if (/SELECT id, labourMode FROM `labours`/.test(sql)) return [[{ id: 4, labourMode: "PERSON" }]];
        return [[]];
    }),
}));

import { buildReopenValidationBlocks } from "./duplicate-guards";
import { validateAssignmentBlocks, checkVehicleAvailability, checkTimeLogShiftConflict, checkFutureBlockShiftConflict } from "./availability";

const day = { startDate: "2026-07-01", endDate: "2026-07-03" };

beforeEach(() => { calls.length = 0; resourceRow = null; conflictBlocks = []; });

describe("inactive vehicle/operator -> clear 409, not TypeError 500 (#20)", () => {
    it("names an INACTIVE vehicle", async () => {
        resourceRow = { status: "INACTIVE", vehicleCode: "VEH-0009", regNo: "DXB 9" };
        await expect(validateAssignmentBlocks([{ blockType: "VEHICLE", vehicleId: 9, ...day }]))
            .rejects.toMatchObject({ status: 409, message: expect.stringMatching(/VEH-0009 \(DXB 9\).*INACTIVE/) });
    });
    it("names an ON_LEAVE operator", async () => {
        resourceRow = { status: "ON_LEAVE", operatorCode: "OPR-0003", name: "Ali" };
        await expect(validateAssignmentBlocks([{ blockType: "OPERATOR", operatorId: 3, ...day }]))
            .rejects.toMatchObject({ status: 409, message: expect.stringMatching(/OPR-0003 Ali.*ON_LEAVE/) });
    });
    it("names the operator of a vehicle block (withOperator)", async () => {
        resourceRow = { status: "BLOCKED", operatorCode: "OPR-0004", name: "Omar" };
        // vehicle row also resolves to the same fake row; both paths must produce a 409 AppError
        await expect(validateAssignmentBlocks([{ blockType: "VEHICLE", vehicleId: 9, withOperator: true, operatorId: 4, ...day }]))
            .rejects.toMatchObject({ status: 409 });
    });
    it("handles a labour person that is not ACTIVE", async () => {
        resourceRow = { status: "INACTIVE", labourCode: "LAB-1", labourType: "Mason" };
        await expect(validateAssignmentBlocks([{ blockType: "LABOUR", labourTypeId: 4, ...day }]))
            .rejects.toMatchObject({ status: 409, message: expect.stringContaining("LAB-1 Mason") });
    });
    it("says so when the resource row no longer exists", async () => {
        resourceRow = null;
        await expect(validateAssignmentBlocks([{ blockType: "VEHICLE", vehicleId: 99, ...day }]))
            .rejects.toMatchObject({ status: 409, message: expect.stringContaining("no longer exists") });
    });
});

describe("conflict queries (#23 detour parent flags, #30 DATE())", () => {
    it("vehicle conflict query reads the PARENT detour block's weekend/shift pattern", async () => {
        resourceRow = { status: "ACTIVE" };
        await checkVehicleAvailability(1, "2026-07-01", "2026-07-03");
        const sql = calls.find(s => /FROM `assignment_blocks` b/.test(s) && /b\.vehicleId = \?/.test(s));
        expect(sql).toMatch(/LEFT JOIN `assignment_blocks` pb ON pb\.id = b\.detourBlockId/);
        expect(sql).toMatch(/IF\(pb\.id IS NULL, b\.isTimedShift, pb\.isTimedShift\) AS isTimedShift/);
        expect(sql).toMatch(/b\.includeWeekendsForAutoLogs = 1 OR pb\.includeWeekendsForAutoLogs = 1/);
    });
    it("time-log shift conflict compares DATE(dtl.date) so legacy noon rows are seen", async () => {
        await checkTimeLogShiftConflict({
            vehicleId: 1, dateStr: "2026-07-02",
            intervalStart: new Date(2026, 6, 2, 8), intervalEnd: new Date(2026, 6, 2, 16),
        });
        expect(calls.some(s => /DATE\(dtl\.date\) IN \(\?, \?, \?\)/.test(s))).toBe(true);
    });
    it("future-block check looks up existing logs by DATE(date)", async () => {
        // seed one candidate block so the per-day existing-log lookup runs
        const { dbTenant } = await import("@/app/lib/db");
        dbTenant.mockImplementationOnce(async (sql) => { calls.push(sql); return [[{ weekendDays: [] }]]; });
        dbTenant.mockImplementationOnce(async (sql) => {
            calls.push(sql);
            return [[{ id: 5, startDate: new Date(2026, 6, 1), endDate: new Date(2026, 6, 5), isTimedShift: 0, includeWeekendsForAutoLogs: 1, assignmentId: 2, assignmentCode: "A", companyName: "C", projectName: "P", blockPosition: 1 }]];
        });
        await checkFutureBlockShiftConflict({
            excludeBlockId: 1, vehicleId: 1, dateStr: "2026-07-02",
            intervalStart: new Date(2026, 6, 2, 8), intervalEnd: new Date(2026, 6, 2, 16),
        });
        expect(calls.some(s => /assignmentBlockId = \? AND DATE\(date\) = \?/.test(s))).toBe(true);
    });
});

describe("re-opening a COMPLETED assignment re-validates availability (#21)", () => {
    const rows = [{ id: 1, blockType: "VEHICLE", vehicleId: 9, status: "ACTIVE", withOperator: 0, startDate: "2026-07-01", endDate: "2026-07-03" }];
    it("is refused when the vehicle was booked elsewhere meanwhile", async () => {
        resourceRow = { status: "ACTIVE" };
        conflictBlocks = [{ blockId: 50, startDate: new Date(2026, 6, 2), endDate: new Date(2026, 6, 4), includeWeekendsForAutoLogs: 1, isTimedShift: 0, assignmentId: 8, assignmentCode: "ASG-0008", companyName: "Acme", projectName: "P", blockPosition: 1 }];
        await expect(validateAssignmentBlocks(buildReopenValidationBlocks(rows), 1))
            .rejects.toMatchObject({ status: 409, message: expect.stringContaining("ASG-0008") });
    });
    it("passes when nothing else holds the vehicle", async () => {
        resourceRow = { status: "ACTIVE" };
        await expect(validateAssignmentBlocks(buildReopenValidationBlocks(rows), 1)).resolves.toBeUndefined();
    });
    it("a STOPPED block does not hold the resource, so it never blocks the re-open", async () => {
        resourceRow = { status: "ACTIVE" };
        conflictBlocks = [{ blockId: 50, startDate: new Date(2026, 6, 2), endDate: new Date(2026, 6, 4), includeWeekendsForAutoLogs: 1, isTimedShift: 0, assignmentId: 8, assignmentCode: "ASG-0008", companyName: "Acme", projectName: "P", blockPosition: 1 }];
        const stopped = [{ ...rows[0], status: "STOPPED" }];
        await expect(validateAssignmentBlocks(buildReopenValidationBlocks(stopped), 1)).resolves.toBeUndefined();
    });
});
