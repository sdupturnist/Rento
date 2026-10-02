import { describe, it, expect } from "vitest";
import { resolveSmtpTestConfig } from "./smtp-test";

const existing = { host: "smtp.saved.com", port: 587, username: "u", password: "enc", fromEmail: "a@b.co", fromName: "N" };
const dec = (v) => `dec(${v})`;

describe("resolveSmtpTestConfig", () => {
    it("reuses stored password for the saved host when placeholder sent", () => {
        const out = resolveSmtpTestConfig({ host: "smtp.saved.com", password: "********", port: 0, username: "" }, existing, dec);
        expect(out.password).toBe("dec(enc)");
        expect(out.port).toBe(587);
    });
    it("reuses stored password when host omitted", () => {
        expect(resolveSmtpTestConfig({ host: "", password: "", port: 0 }, existing, dec).password).toBe("dec(enc)");
    });
    it("host comparison is case/whitespace insensitive", () => {
        expect(resolveSmtpTestConfig({ host: " SMTP.Saved.com ", password: "********" }, existing, dec).password).toBe("dec(enc)");
    });
    it("never substitutes the stored password for a different host", () => {
        expect(() => resolveSmtpTestConfig({ host: "evil.example.com", password: "********" }, existing, dec)).toThrow(/different from the saved/);
        expect(() => resolveSmtpTestConfig({ host: "evil.example.com", password: "" }, existing, dec)).toThrow();
    });
    it("different host with its own password is used as given", () => {
        const out = resolveSmtpTestConfig({ host: "other.com", password: "pw", username: "x" }, existing, dec);
        expect(out.password).toBe("pw");
        expect(out.username).toBe("x");
    });
    it("keeps a supplied password for the saved host", () => {
        expect(resolveSmtpTestConfig({ host: "smtp.saved.com", password: "typed" }, existing, dec).password).toBe("typed");
    });
});
