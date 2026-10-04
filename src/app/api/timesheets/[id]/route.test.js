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

describe("PATCH /api/timesheets/[id] display-only changes on an APPROVED timesheet", () => {
    const call = (body) => PATCH({ json: async () => body }, { params: Promise.resolve({ id: "3" }) });
    const stored = (status, approved) => dbTenant.mockImplementation(async (sql) => {
        if (/^SELECT status, approvedAt, attachmentPath/.test(sql)) {
            return [[{ status, approvedAt: approved ? new Date() : null, attachmentPath: null }]];
        }
        if (/^SELECT \*/.test(sql)) return [[{ id: 3 }]];
        return [{ affectedRows: 1 }];
    });

    it("lets the view mode be changed (it changes how the timesheet is shown, not its data)", async () => {
        stored("DRAFT", true);
        for (const viewMode of ["DETAILED", "GROUP_BY_RESOURCE", "GROUP_BY_DETOUR"]) {
            const res = await call({ action: "update-view-mode", viewMode });
            expect(res.status).toBe(200);
        }
        expect(dbTenant.mock.calls.some(([sql]) => /SET viewMode = \?/.test(sql))).toBe(true);
    });

    it("lets the PDF include-options be changed", async () => {
        stored("DRAFT", true);
        const res = await call({ action: "update-pdf-preferences", includeVehicleDetailsInPdf: true, includeOperatorInPdf: false, includeShiftTimeInPdf: true, includeBilledHoursInPdf: false });
        expect(res.status).toBe(200);
        expect(dbTenant.mock.calls.some(([sql]) => /includeVehicleDetailsInPdf = \?/.test(sql))).toBe(true);
    });

    it("still refuses to change the DATA of an approved timesheet (status, notes)", async () => {
        stored("DRAFT", true);
        expect((await call({ status: "DRAFT" })).status).toBe(403);
        expect((await call({ action: "update-notes", notes: "x" })).status).toBe(403);
    });

    it("rejects an unknown view mode", async () => {
        stored("DRAFT", true);
        expect((await call({ action: "update-view-mode", viewMode: "EVIL" })).status).toBe(400);
    });

    it("an INVOICED timesheet stays fully locked, view mode included", async () => {
        stored("INVOICED", true);
        expect((await call({ action: "update-view-mode", viewMode: "DETAILED" })).status).toBe(403);
        expect((await call({ action: "update-pdf-preferences" })).status).toBe(403);
    });
});
