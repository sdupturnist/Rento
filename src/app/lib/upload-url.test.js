import { describe, it, expect } from "vitest";
import { isStoredUploadUrl, attachmentUrlError, isDeletableUploadUrl } from "./upload-url";

describe("attachmentUrlError", () => {
    it("accepts empty / untouched values and real upload URLs", () => {
        expect(attachmentUrlError(undefined)).toBeNull();
        expect(attachmentUrlError(null)).toBeNull();
        expect(attachmentUrlError("")).toBeNull();
        expect(attachmentUrlError("/api/uploads/expense/3/attachments/1-a.pdf")).toBeNull();
        expect(attachmentUrlError("/api/storage/expense/3/a.pdf")).toBeNull();
    });
    it("rejects script/data/external/bare-key values", () => {
        for (const bad of ["javascript:alert(1)", "data:text/html,x", "https://evil.com/a.pdf", "vehicle/1/a.pdf", "/api/uploads/../../etc/passwd", "//evil.com"]) {
            expect(attachmentUrlError(bad)).toMatch(/not a valid uploaded file/);
        }
    });
    it("an unchanged legacy value is still accepted so old records stay editable", () => {
        expect(attachmentUrlError("/uploads/legacy.pdf", "/uploads/legacy.pdf")).toBeNull();
        expect(attachmentUrlError("/uploads/other.pdf", "/uploads/legacy.pdf")).not.toBeNull();
    });
});

describe("isDeletableUploadUrl", () => {
    it("only upload-store URLs (incl. legacy /uploads/) may be turned into a delete", () => {
        expect(isDeletableUploadUrl("/api/uploads/a/b.pdf")).toBe(true);
        expect(isDeletableUploadUrl("/uploads/a/b.pdf")).toBe(true);
        expect(isDeletableUploadUrl("vehicle/12/attachments/b.pdf")).toBe(false);
        expect(isDeletableUploadUrl("https://x.com/api/uploads/a.pdf")).toBe(false);
        expect(isDeletableUploadUrl("/api/uploads/../x")).toBe(false);
        expect(isStoredUploadUrl("/uploads/a.pdf")).toBe(false);
    });
});
