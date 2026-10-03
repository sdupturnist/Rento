import { describe, it, expect, vi, beforeEach } from "vitest";

const tx = { execute: vi.fn() };
const dbTenant = vi.fn();
vi.mock("@/app/lib/db", () => ({
    dbTenant: (...a) => dbTenant(...a),
    withTenantTransaction: vi.fn(async (cb) => cb(tx)),
}));
vi.mock("@/app/lib/auth", () => ({ getSession: vi.fn().mockResolvedValue({ userId: 1 }) }));
vi.mock("@/app/lib/permissions", () => ({ verifySessionPermission: vi.fn().mockResolvedValue(true) }));
vi.mock("@/app/lib/logger", () => ({ logActivity: vi.fn() }));
vi.mock("@/app/lib/daily-time-log-columns", () => ({ ensureDailyTimeLogColumns: vi.fn() }));
vi.mock("@/app/lib/labour-mode", () => ({ getLabourSettingsStrict: vi.fn().mockResolvedValue({ labourOtEnabled: false }) }));
vi.mock("@/app/lib/availability", () => ({ checkTimeLogShiftConflict: vi.fn().mockResolvedValue({ conflict: false }) }));

import { POST } from "./route";

// 3-day VEHICLE block entirely in the past; the middle day (2020-01-02) is covered by a locked timesheet.
function setup(lockedPeriods) {
    dbTenant.mockReset();
    tx.execute.mockReset();
    dbTenant.mockImplementation(async (sql) => {
        if (/company_settings/.test(sql)) return [[{ fullDayHours: 8, weekendDays: [] }]];
        return [[{}]];
    });
    tx.execute.mockImplementation(async (sql) => {
        if (/FROM `assignments`/.test(sql)) return [[{ id: 1, status: "ACTIVE", customerId: 10, projectId: 20, isInternal: 0 }]];
        if (/FROM `assignment_blocks` WHERE assignmentId IN/.test(sql)) {
            return [[{ id: 100, assignmentId: 1, blockType: "VEHICLE", vehicleId: 5, withOperator: 0, enableAutoTimeLogs: 1, status: "ACTIVE", startDate: new Date(2020, 0, 1), endDate: new Date(2020, 0, 3) }]];
        }
        if (/FROM `timesheets`/.test(sql)) return [lockedPeriods];
        if (/FROM `vehicles`/.test(sql)) return [[{ regNo: "A1", baseRentAmount: 100, baseRentType: "DAILY" }]];
        if (/FROM `daily_time_logs`/.test(sql)) return [[]];
        return [[]];
    });
}

const insertedDates = () => tx.execute.mock.calls.filter(([sql]) => /INSERT INTO `daily_time_logs`/.test(sql)).map(([, p]) => p[0].getDate());
const run = () => POST({ json: async () => ({ assignmentId: 1 }) });

describe("POST /api/admin/generate-missing-logs", () => {
    beforeEach(() => vi.clearAllMocks());

    it("does not backfill a day inside an approved/invoiced timesheet period", async () => {
        setup([{ startStr: "2020-01-02", endStr: "2020-01-02" }]);
        const res = await run();
        expect(res.status).toBe(200);
        expect(insertedDates()).toEqual([1, 3]);
    });

    it("still backfills every missing day when no timesheet is locked", async () => {
        setup([]);
        const res = await run();
        expect(res.status).toBe(200);
        expect(insertedDates()).toEqual([1, 2, 3]);
    });
});
