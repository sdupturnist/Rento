import { describe, it, expect, vi, beforeEach } from "vitest";

const verify = vi.fn();
vi.mock("@/app/lib/db", () => ({ dbTenant: vi.fn(), withTenantTransaction: vi.fn() }));
vi.mock("@/app/lib/auth", () => ({ getSession: vi.fn().mockResolvedValue({ userId: 7, roleId: 3 }) }));
vi.mock("@/app/lib/permissions", () => ({ verifySessionPermission: (...a) => verify(...a) }));
vi.mock("@/app/lib/logger", () => ({ logActivity: vi.fn() }));
vi.mock("@/app/lib/expense-utils", () => ({ generateExpenseCode: vi.fn() }));
vi.mock("@/app/lib/expense-vat-columns", () => ({ ensureExpenseVatColumns: vi.fn() }));
vi.mock("@/app/lib/expense-vat", async (importOriginal) => ({ ...(await importOriginal()), loadVatContext: async () => ({ enabled: false, rate: 5 }) }));

import { POST } from "./route";

const req = (body) => ({ json: async () => body });
beforeEach(() => verify.mockReset());

describe("POST /api/expenses permission", () => {
    it("a role holding the seeded Expenses:Add is no longer refused (was 403: code checked the unseeded 'Create')", async () => {
        verify.mockImplementation(async (_s, m, a) => m === "Expenses" && a === "Add");
        // missing required fields -> 400 proves the permission gate was passed
        const res = await POST(req({}));
        expect(res.status).toBe(400);
    });
    it("legacy Expenses:Create still passes", async () => {
        verify.mockImplementation(async (_s, m, a) => m === "Expenses" && a === "Create");
        expect((await POST(req({}))).status).toBe(400);
    });
    it("a role with neither (e.g. View only) is still forbidden", async () => {
        verify.mockImplementation(async (_s, m, a) => m === "Expenses" && a === "View");
        expect((await POST(req({}))).status).toBe(403);
    });
    it("rejects a javascript: attachment URL", async () => {
        verify.mockResolvedValue(true);
        const res = await POST(req({ expenseTypeId: 1, date: "2026-10-01", amount: 5, attachmentUrl: "javascript:alert(1)" }));
        expect(res.status).toBe(400);
    });
});
