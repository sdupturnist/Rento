// Resolves the credentials used by POST /api/settings/smtp/test.
// The stored (decrypted) SMTP password may only be reused when the target host
// is the saved host; a different host must be given its own password so the
// stored secret can never be sent to an arbitrary server.
export function resolveSmtpTestConfig(config, existing, decrypt) {
    const out = { ...config };
    const norm = (h) => String(h || "").trim().toLowerCase();
    const passwordMissing = out.password === "********" || !out.password;
    const sameHost = !!existing && (!norm(out.host) || norm(out.host) === norm(existing.host));

    if (!sameHost) {
        if (passwordMissing) {
            const err = new Error("Password is required when testing a host different from the saved SMTP host");
            err.status = 400;
            throw err;
        }
        return out;
    }

    if (passwordMissing || !out.host) {
        out.host = out.host || existing.host;
        out.port = out.port || Number(existing.port);
        out.username = out.username || existing.username;
        out.fromEmail = out.fromEmail || existing.fromEmail;
        out.fromName = out.fromName || existing.fromName;
        out.password = passwordMissing
            ? (existing.password ? decrypt(existing.password) : "")
            : out.password;
    }
    return out;
}
