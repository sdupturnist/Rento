import { describe, it, expect, vi, beforeEach } from "vitest";

const dbTenant = vi.fn();
vi.mock("@/app/lib/db", () => ({ dbTenant: (...a) => dbTenant(...a), withTenantTransaction: vi.fn() }));
vi.mock("@/app/lib/auth", () => ({ verifySession: vi.fn().mockResolvedValue({ userId: 7 }), getSession: vi.fn() }));
vi.mock("@/app/lib/permissions", () => ({ verifySessionPermission: vi.fn().mockResolvedValue(true) }));
const logActivity = vi.fn();
vi.mock("@/app/lib/logger", () => ({ logActivity: (...a) => logActivity(...a) }));
const deleteFilesByUrl = vi.fn();
vi.mock("@/app/lib/storage", () => ({ deleteFilesByUrl: (...a) => deleteFilesByUrl(...a) }));
vi.mock("@/app/lib/timesheet-schema", () => ({ ensureTimesheetColumns: vi.fn() }));
vi.mock("@/app/lib/timesheet-helpers", () => ({ fetchTimesheetLines: vi.fn() }));

import { PATCH } from "./route";

beforeEach(() => {
    dbTenant.mockReset();
    logActivity.mockReset();
    deleteFilesByUrl.mockReset();
    dbTenant.mockImplementation(async (sql) => {
        if (/^SELECT status, approvedAt, attachmentPath/.test(sql)) {
            return [[{ status: "EXPORTED", approvedAt: new Date(), attachmentPath: "/uploads/signed-scan.pdf" }]];
        }
        if (/^SELECT \*/.test(sql)) return [[{ id: 3 }]];
        return [{ affectedRows: 1 }];
    });
});

describe("PATCH /api/timesheets/[id] unapprove", () => {
    it("detaches the signed scan but never deletes the file, and records where it is kept", async () => {
        const res = await PATCH({ json: async () => ({ action: "unapprove" }) }, { params: Promise.resolve({ id: "3" }) });
        expect(res.status).toBe(200);
        expect(deleteFilesByUrl).not.toHaveBeenCalled();
        const update = dbTenant.mock.calls.find(([sql]) => /approvedAt = NULL/.test(sql));
        expect(update).toBeTruthy();
        const unapproveLog = logActivity.mock.calls.find((c) => c[2] === "UNAPPROVE");
        expect(unapproveLog[3]).toContain("/uploads/signed-scan.pdf");
    });
});
