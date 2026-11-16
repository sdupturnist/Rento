import { describe, it, expect, vi } from "vitest";

vi.mock("@/app/lib/db", () => ({ dbTenant: vi.fn(), getTenantPool: vi.fn() }));

const { normalizeAttachmentsInput, legacyColumnsFor, removedAttachmentPaths, legacyBodyToAttachments, replaceInvoiceAttachments } = await import("./invoice-attachments");

describe("invoice attachments", () => {
    it("keeps each file's own signed flag and drops the date on unsigned files", () => {
        const { list, error } = normalizeAttachmentsInput([
            { filePath: "/api/uploads/invoice/1/signed/a.pdf", fileName: "a.pdf", isSignedTimesheet: 1, signatureDate: "2026-11-01T00:00:00.000Z" },
            { filePath: "/api/uploads/invoice/1/signed/b.pdf", fileName: "b.pdf", isSignedTimesheet: 0, signatureDate: "2026-11-02T00:00:00.000Z" },
        ]);
        expect(error).toBeUndefined();
        expect(list.map((a) => a.isSignedTimesheet)).toEqual([1, 0]);
        expect(list[0].signatureDate).toBeInstanceOf(Date);
        expect(list[1].signatureDate).toBeNull();
    });

    it("rejects a path that is neither uploaded nor already on the invoice", () => {
        expect(normalizeAttachmentsInput([{ filePath: "javascript:alert(1)" }]).error).toMatch(/not a valid/);
        const prev = [{ filePath: "/uploads/legacy.pdf" }];
        expect(normalizeAttachmentsInput([{ filePath: "/uploads/legacy.pdf" }], prev).error).toBeUndefined();
    });

    it("de-duplicates paths and skips empty entries", () => {
        const { list } = normalizeAttachmentsInput([
            { filePath: "/api/uploads/x.pdf" }, { filePath: "/api/uploads/x.pdf" }, { filePath: "" }, null,
        ]);
        expect(list).toHaveLength(1);
    });

    it("mirrors legacy columns: first file, any-signed, latest signature date", () => {
        const d1 = new Date("2026-11-01"), d2 = new Date("2026-11-05");
        const legacy = legacyColumnsFor([
            { filePath: "/api/uploads/a.pdf", fileName: "a.pdf", isSignedTimesheet: 0, signatureDate: null },
            { filePath: "/api/uploads/b.pdf", fileName: "b.pdf", isSignedTimesheet: 1, signatureDate: d1 },
            { filePath: "/api/uploads/c.pdf", fileName: "c.pdf", isSignedTimesheet: 1, signatureDate: d2 },
        ]);
        expect(legacy).toEqual({ attachmentPath: "/api/uploads/a.pdf", attachmentName: "a.pdf", isSignedTimesheet: 1, signatureDate: d2 });
        expect(legacyColumnsFor([])).toEqual({ attachmentPath: null, attachmentName: null, isSignedTimesheet: 0, signatureDate: null });
    });

    it("lists only stored files that were removed", () => {
        expect(removedAttachmentPaths(
            [{ filePath: "/api/uploads/a.pdf" }, { filePath: "/api/uploads/b.pdf" }],
            [{ filePath: "/api/uploads/b.pdf" }, { filePath: "/api/uploads/c.pdf" }],
        )).toEqual(["/api/uploads/a.pdf"]);
    });

    it("converts the older single-file request shape", () => {
        const prev = [{ filePath: "/api/uploads/a.pdf", fileName: "a.pdf", isSignedTimesheet: 1 }, { filePath: "/api/uploads/b.pdf", fileName: "b.pdf", isSignedTimesheet: 0 }];
        expect(legacyBodyToAttachments({}, prev)).toBeNull();
        expect(legacyBodyToAttachments({ attachmentPath: null }, prev)).toEqual([]);
        const out = legacyBodyToAttachments({ attachmentPath: "/api/uploads/new.pdf", attachmentName: "new.pdf", isSignedTimesheet: 0 }, prev);
        expect(out.map((a) => a.filePath)).toEqual(["/api/uploads/new.pdf", "/api/uploads/b.pdf"]);
        expect(out[0].isSignedTimesheet).toBe(0);
    });

    it("keeps a signed-without-file flag when a save has no files before or after", async () => {
        const calls = [];
        const exec = async (sql, params) => { calls.push({ sql, params }); return [[]]; };
        await replaceInvoiceAttachments(exec, 7, [], { previousAttachments: [], keepSigned: { isSignedTimesheet: 1, signatureDate: "2026-11-03" } });
        const upd = calls.find((c) => c.sql.startsWith("UPDATE"));
        expect(upd.params[2]).toBe(1);
        expect(upd.params[3]).toBeInstanceOf(Date);

        calls.length = 0;
        await replaceInvoiceAttachments(exec, 7, [], { previousAttachments: [{ filePath: "/api/uploads/a.pdf" }], keepSigned: { isSignedTimesheet: 1 } });
        expect(calls.find((c) => c.sql.startsWith("UPDATE")).params[2]).toBe(0);
    });
});
