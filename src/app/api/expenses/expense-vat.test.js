import { describe, it, expect, vi, beforeEach } from "vitest";

const verify = vi.fn();
const dbTenant = vi.fn();
let inserted;
let vatCtx = { enabled: false, rate: 5 };
vi.mock("@/app/lib/db", () => ({
    dbTenant: (...a) => dbTenant(...a),
    withTenantTransaction: async (cb) => cb({
        execute: async (sql, params) => {
            if (/INSERT INTO `expenses`/.test(sql)) { inserted = params; return [{ insertId: 4 }]; }
            return [[{ id: 4, expenseCode: "EXP-1", expenseType_name: "Fuel" }]];
        },
    }),
}));
vi.mock("@/app/lib/auth", () => ({ getSession: vi.fn().mockResolvedValue({ userId: 7, roleId: 3 }) }));
vi.mock("@/app/lib/permissions", () => ({ verifySessionPermission: (...a) => verify(...a) }));
vi.mock("@/app/lib/logger", () => ({ logActivity: vi.fn() }));
vi.mock("@/app/lib/expense-utils", () => ({ generateExpenseCode: async () => "EXP-1" }));
vi.mock("@/app/lib/expense-vat-columns", () => ({ ensureExpenseVatColumns: vi.fn() }));
vi.mock("@/app/lib/expense-vat", async (importOriginal) => ({ ...(await importOriginal()), loadVatContext: async () => vatCtx }));

import { POST } from "./route";

const body = (extra = {}) => ({ json: async () => ({ expenseTypeId: 1, date: "2026-10-01", amount: 25, ...extra }) });
beforeEach(() => { verify.mockReset(); dbTenant.mockReset(); inserted = null; vatCtx = { enabled: false, rate: 5 }; verify.mockResolvedValue(true); });
// the last 7 INSERT params: supplierId, supplierName, supplierTrn, vatApplicable, vatPercentage, vatAmount, totalAmount
const vatTail = () => inserted.slice(-7);

describe("POST /api/expenses VAT", () => {
    it("company VAT off: VAT input is ignored, total equals the net amount", async () => {
        await POST(body({ amount: 100, vatApplicable: true, vatPercentage: 5 }));
        expect(vatTail().slice(3)).toEqual([0, 0, 0, 100]);
    });
    it("company VAT on: stores rate, VAT and gross total, with the supplier TRN snapshot", async () => {
        vatCtx = { enabled: true, rate: 5 };
        const res = await POST(body({ amount: 200, vatApplicable: true, vatPercentage: 5, supplierName: "Quick Fix Garage", supplierTrn: " 1002 3456 " }));
        expect(res.status).toBe(201);
        expect(vatTail()).toEqual([null, "Quick Fix Garage", "10023456", 1, 5, 10, 210]);
    });
    it("VAT not ticked: zero VAT even when a rate is sent", async () => {
        vatCtx = { enabled: true, rate: 5 };
        await POST(body({ amount: 50, vatApplicable: false, vatPercentage: 5 }));
        expect(vatTail().slice(3)).toEqual([0, 0, 0, 50]);
    });
    it("rejects a rate above 100", async () => {
        vatCtx = { enabled: true, rate: 5 };
        await POST(body({ amount: 100, vatApplicable: true, vatPercentage: 50 }));
        expect(vatTail().slice(3)).toEqual([1, 5, 5, 105]);
    });
});
