import { describe, it, expect, vi, beforeEach } from "vitest";

const sendMail = vi.fn().mockResolvedValue(undefined);
const dbTenant = vi.fn();
const generateQuotePDFBuffer = vi.fn();

vi.mock("@/app/lib/auth", () => ({ verifySession: vi.fn().mockResolvedValue({ userId: 1, email: "a@b.c" }) }));
vi.mock("@/app/lib/permissions", () => ({ verifySessionPermission: vi.fn().mockResolvedValue(true) }));
vi.mock("@/app/lib/db", () => ({ dbTenant }));
vi.mock("@/app/lib/email", () => ({ sendMail }));
vi.mock("@/app/lib/logger", () => ({ logActivity: vi.fn() }));
vi.mock("@/app/lib/quote-schema", () => ({ ensureQuoteSchema: vi.fn() }));
vi.mock("@/app/lib/quote-item-helpers", () => ({ fetchQuoteItems: vi.fn().mockResolvedValue([]) }));
vi.mock("@/app/lib/quote-pdf", () => ({ generateQuotePDFBuffer }));

const { POST } = await import("./route");

beforeEach(() => {
    sendMail.mockClear();
    dbTenant.mockReset();
    generateQuotePDFBuffer.mockReset();
    dbTenant.mockImplementation(async (sql) => {
        if (/FROM `quotes` q/.test(sql)) return [[{ id: 7, quoteNumber: "QUO-00007", status: "DRAFT", customer_email: "c@x.com", customer_companyName: "Acme" }]];
        return [[{}]];
    });
});

describe("quote e-mail never goes out without its PDF (audit #16)", () => {
    it("PDF generation failure -> 500, no mail sent, quote not marked SENT", async () => {
        generateQuotePDFBuffer.mockRejectedValue(new Error("boom"));
        const res = await POST(new Request("http://x/api/quotes/7/send", { method: "POST" }), { params: Promise.resolve({ id: "7" }) });
        expect(res.status).toBe(500);
        expect((await res.json()).message).toMatch(/PDF could not be generated/);
        expect(sendMail).not.toHaveBeenCalled();
        expect(dbTenant.mock.calls.some(([sql]) => /UPDATE `quotes`/.test(sql))).toBe(false);
    });

    it("PDF OK -> mail sent with the PDF attached and quote marked SENT (unchanged happy path)", async () => {
        generateQuotePDFBuffer.mockResolvedValue(Buffer.from("%PDF-1"));
        const res = await POST(new Request("http://x/api/quotes/7/send", { method: "POST" }), { params: Promise.resolve({ id: "7" }) });
        expect(res.status).toBe(200);
        expect(sendMail).toHaveBeenCalledTimes(1);
        expect(sendMail.mock.calls[0][0].attachments).toEqual([{ filename: "QUO-00007.pdf", content: Buffer.from("%PDF-1") }]);
        expect(dbTenant.mock.calls.some(([sql]) => /UPDATE `quotes` SET sentAt = NOW\(\), status = 'SENT'/.test(sql))).toBe(true);
    });
});
