import { describe, it, expect, vi, beforeEach } from "vitest";

const quotes = new Map();
vi.mock("@/app/lib/db", () => ({
    dbTenant: vi.fn(async (sql, params) => {
        if (sql.startsWith("SELECT id, customerId, projectId FROM `quotes`")) {
            const q = quotes.get(params[0]);
            return [q ? [q] : []];
        }
        return [[]];
    }),
    getTenantPool: () => ({ query: async () => [[{ COLUMN_NAME: "quoteId" }]] }),
}));
vi.mock("@/app/lib/quote-schema", () => ({ ensureQuoteSchema: vi.fn(async () => {}) }));

const { assignmentQuoteError, normalizeQuoteId } = await import("./assignment-quote");

describe("assignment -> quotation link", () => {
    beforeEach(() => {
        quotes.clear();
        quotes.set(1, { id: 1, customerId: 10, projectId: 100 });
        quotes.set(2, { id: 2, customerId: 10, projectId: null });
        quotes.set(3, { id: 3, customerId: 20, projectId: 200 });
    });

    it("no quote is always fine", async () => {
        expect(await assignmentQuoteError({ quoteId: null, customerId: 10, projectId: 100 })).toBeNull();
        expect(normalizeQuoteId("")).toBeNull();
        expect(normalizeQuoteId(0)).toBeNull();
        expect(normalizeQuoteId("5")).toBe(5);
    });

    it("accepts the customer's quote for the same project or a customer-wide quote", async () => {
        expect(await assignmentQuoteError({ quoteId: 1, customerId: 10, projectId: 100 })).toBeNull();
        expect(await assignmentQuoteError({ quoteId: 2, customerId: 10, projectId: 999 })).toBeNull();
    });

    it("rejects another customer's quote, another project's quote, a missing quote, or an internal assignment", async () => {
        expect(await assignmentQuoteError({ quoteId: 3, customerId: 10, projectId: 100 })).toMatch(/different customer/);
        expect(await assignmentQuoteError({ quoteId: 1, customerId: 10, projectId: 101 })).toMatch(/different project/);
        expect(await assignmentQuoteError({ quoteId: 99, customerId: 10, projectId: 100 })).toMatch(/no longer exists/);
        expect(await assignmentQuoteError({ quoteId: 1, customerId: 10, projectId: 100, isInternal: true })).toMatch(/internal/);
    });
});
