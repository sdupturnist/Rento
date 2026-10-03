import nodemailer from "nodemailer";
import { dbTenant } from "@/app/lib/db";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { renderEmailTemplate, escapeHtml } from "@/app/lib/email-html";

export async function ensureSmtpColumns() {
    const [rows] = await dbTenant(
        `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'smtp_settings'
           AND COLUMN_NAME IN ('provider', 'apiKey')`
    );
    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));

    if (!existingColumns.has("provider")) {
        await dbTenant("ALTER TABLE `smtp_settings` ADD COLUMN `provider` VARCHAR(20) NOT NULL DEFAULT 'SMTP'");
    }
    if (!existingColumns.has("apiKey")) {
        await dbTenant("ALTER TABLE `smtp_settings` ADD COLUMN `apiKey` VARCHAR(255) NULL DEFAULT NULL");
    }
}

// Providers with a single, fixed authenticated sender — the configured fromEmail/fromName always wins.
const FIXED_SENDER_PROVIDERS = new Set(["SMTP", "MAILEROO"]);

export async function sendMail(params) {
    await ensureSmtpColumns();
    const settings = (await dbTenant("SELECT * FROM `smtp_settings` LIMIT 1"))[0][0];
    if (!settings) {
        throw new Error("Email settings are not configured");
    }
    let html = params.html;
    if (!html && params.template) {
        const templatePath = path.join(process.cwd(), "src", "templates", "emails", params.template);
        const raw = await fs.readFile(templatePath, "utf-8");
        html = renderTemplate(raw, params.variables || {});
    }

    const provider = settings.provider || "SMTP";
    // Maileroo/SMTP only support the one authenticated sender; Brevo's API can send as any verified sender,
    // so a caller-supplied fromEmail/fromName (e.g. the logged-in user) is only honored there.
    const fromEmail = (!FIXED_SENDER_PROVIDERS.has(provider) && params.fromEmail) || settings.fromEmail;
    const fromName = (!FIXED_SENDER_PROVIDERS.has(provider) && params.fromName) || settings.fromName;

    if (provider === "BREVO") {
        await sendViaBrevo(settings, { ...params, html, fromEmail, fromName });
    } else {
        await sendViaSmtp(settings, { ...params, html, fromEmail, fromName });
    }
}

async function sendViaSmtp(settings, params) {
    const transporter = nodemailer.createTransport({
        host: settings.host,
        port: Number(settings.port),
        secure: settings.secure,
        auth: {
            user: settings.username,
            pass: settings.password ? decryptSecret(settings.password) : "",
        },
        family: 4, // Force IPv4
        connectionTimeout: 10000,
        greetingTimeout: 10000,
    });
    await transporter.sendMail({
        from: `"${params.fromName}" <${params.fromEmail}>`,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html,
        attachments: params.attachments,
    });
}

async function sendViaBrevo(settings, params) {
    if (!settings.apiKey) {
        throw new Error("Brevo API key is not configured");
    }
    const toList = (Array.isArray(params.to) ? params.to : [params.to]).map((email) => ({ email }));
    const body = {
        sender: { email: params.fromEmail, name: params.fromName },
        to: toList,
        subject: params.subject,
        htmlContent: params.html || `<p>${escapeHtml(params.text || "")}</p>`,
    };
    if (params.attachments?.length) {
        body.attachment = params.attachments.map((a) => ({
            name: a.filename,
            content: Buffer.isBuffer(a.content) ? a.content.toString("base64") : a.content,
        }));
    }

    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
            "api-key": decryptSecret(settings.apiKey),
            "content-type": "application/json",
            "accept": "application/json",
        },
        body: JSON.stringify(body),
    });
    if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.message || `Brevo API error (${res.status})`);
    }
}

function renderTemplate(raw, variables) {
    // Values are HTML-escaped (except pre-built LOGO_HTML) - see email-html.js.
    return renderEmailTemplate(raw, variables);
}
const ENC_PREFIX = "enc:";
function getEncryptionKey() {
    const key = process.env.SMTP_SECRET_KEY;
    if (!key || key.length < 32) {
        throw new Error("SMTP_SECRET_KEY must be set to at least 32 characters for encryption");
    }
    return crypto.createHash("sha256").update(key).digest(); // 32 bytes
}
export function encryptSecret(value) {
    const iv = crypto.randomBytes(12);
    const key = getEncryptionKey();
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return ENC_PREFIX + Buffer.concat([iv, tag, encrypted]).toString("base64");
}
export function decryptSecret(value) {
    if (!value.startsWith(ENC_PREFIX))
        return value;
    const buf = Buffer.from(value.slice(ENC_PREFIX.length), "base64");
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const data = buf.subarray(28);
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString("utf8");
}
