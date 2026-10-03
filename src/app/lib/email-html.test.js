import { describe, it, expect } from "vitest";
import { escapeHtml, renderEmailTemplate, buildEmailLogoHtml } from "./email-html";

describe("escapeHtml", () => {
    it("leaves ordinary text byte-for-byte unchanged", () => {
        for (const t of ["Acme Trading LLC", "Dear Customer", "+971 50 123 4567", "Valid until 12 Dec 2026", "A-1/B_2 (x), y.z"]) {
            expect(escapeHtml(t)).toBe(t);
        }
    });
    it("escapes markup characters", () => {
        expect(escapeHtml(`<img src=x onerror="a()">&'`)).toBe("&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;&#39;");
    });
    it("handles null/undefined/numbers", () => {
        expect(escapeHtml(null)).toBe("");
        expect(escapeHtml(undefined)).toBe("");
        expect(escapeHtml(30)).toBe("30");
    });
});

describe("renderEmailTemplate", () => {
    const tpl = "<p>Dear {{CUSTOMER_NAME}},</p>{{LOGO_HTML}}<a href=\"{{RESET_URL}}\">go</a>{{MISSING}}";
    it("escapes values, keeps LOGO_HTML raw, blanks missing keys", () => {
        const out = renderEmailTemplate(tpl, {
            CUSTOMER_NAME: "<script>alert(1)</script>",
            LOGO_HTML: "<img src=\"/l.png\" />",
            RESET_URL: "https://x.com/reset?token=a.b-c&u=1",
        });
        expect(out).toBe("<p>Dear &lt;script&gt;alert(1)&lt;/script&gt;,</p><img src=\"/l.png\" /><a href=\"https://x.com/reset?token=a.b-c&amp;u=1\">go</a>");
    });
    it("normal names render identically to the old unescaped output", () => {
        expect(renderEmailTemplate("Dear {{CUSTOMER_NAME}},", { CUSTOMER_NAME: "Acme Trading LLC" })).toBe("Dear Acme Trading LLC,");
    });
});

describe("buildEmailLogoHtml", () => {
    it("escapes app name, initials and logo url in both variants", () => {
        const a = buildEmailLogoHtml({ absoluteLogoUrl: "https://x.com/a.png\" onerror=\"x", appName: "<b>App</b>", appInitials: "A" });
        expect(a).not.toContain("<b>");
        expect(a).not.toContain("\" onerror=\"");
        const b = buildEmailLogoHtml({ absoluteLogoUrl: "", appName: "<b>App</b>", appInitials: "<i>" });
        expect(b).toContain("&lt;b&gt;App&lt;/b&gt;");
        expect(b).toContain("&lt;i&gt;");
    });
    it("is unchanged for a normal name", () => {
        expect(buildEmailLogoHtml({ absoluteLogoUrl: "https://x.com/a.png", appName: "RentO", appInitials: "R" }))
            .toBe('<img src="https://x.com/a.png" alt="RentO" style="height:42px; width:auto; object-fit:contain;" />');
    });
});
