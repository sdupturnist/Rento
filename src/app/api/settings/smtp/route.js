import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { dbTenant } from "@/app/lib/db";
import { z } from "zod";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { ensureSmtpColumns, encryptSecret } from "@/app/lib/email";
import { logActivity } from "@/app/lib/logger";
import { zodErrorBody } from "@/app/lib/zod-response";

const smtpSchema = z.object({
    provider: z.enum(["MAILEROO", "BREVO", "SMTP"]).default("SMTP"),
    host: z.string().optional().default(""),
    port: z.string().or(z.number()).optional().transform(val => val ? Number(val) : 0),
    username: z.string().optional().default(""),
    password: z.string().optional().default(""),
    apiKey: z.string().optional().default(""),
    fromEmail: z.string().email("Invalid email address"),
    fromName: z.string().min(1, "Sender name is required"),
}).superRefine((data, ctx) => {
    if (data.provider === "BREVO") {
        if (!data.apiKey) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "API key is required", path: ["apiKey"] });
    } else {
        if (!data.host) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Hostname is required", path: ["host"] });
        if (!data.port) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Port is required", path: ["port"] });
        if (!data.username) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Username is required", path: ["username"] });
        if (!data.password) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Password is required", path: ["password"] });
    }
});

const defaults = {
    provider: "SMTP",
    host: "",
    port: 587,
    username: "",
    password: "",
    apiKey: "",
    fromEmail: "",
    fromName: "",
};

export async function GET() {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canView = await verifySessionPermission(session, "Settings", "View");
        if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        await ensureSmtpColumns();
        const [rows] = await dbTenant("SELECT * FROM `smtp_settings` LIMIT 1");
        const settings = rows?.[0];

        if (!settings) return NextResponse.json(defaults);

        // Never return the real credentials to the client — "********" is the sentinel the POST
        // handler below already recognizes as "keep the existing stored value unchanged".
        return NextResponse.json({
            ...settings,
            password: settings.password ? "********" : "",
            apiKey: settings.apiKey ? "********" : "",
        });
    } catch (error) {
        console.error("Error loading SMTP settings:", error);
        return NextResponse.json({ message: "Error loading settings" }, { status: 500 });
    }
}

export async function POST(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Settings", "Edit");
        if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        await ensureSmtpColumns();
        const body = await request.json();
        const parsed = smtpSchema.parse(body);

        const [existingRows] = await dbTenant("SELECT * FROM `smtp_settings` LIMIT 1");
        const existing = existingRows?.[0];

        let passwordToSave = parsed.password;
        if (parsed.password === "********" && existing?.password) {
            passwordToSave = existing.password;
        } else if (passwordToSave) {
            passwordToSave = encryptSecret(passwordToSave);
        }
        let apiKeyToSave = parsed.apiKey;
        if (parsed.apiKey === "********" && existing?.apiKey) {
            apiKeyToSave = existing.apiKey;
        } else if (apiKeyToSave) {
            apiKeyToSave = encryptSecret(apiKeyToSave);
        }
        // Secure (implicit TLS) is only conventional on port 465; STARTTLS on 587 etc. is handled automatically by nodemailer.
        const secure = parsed.port === 465;

        if (existing) {
            await dbTenant(`
                UPDATE \`smtp_settings\` SET
                    provider = ?, host = ?, port = ?, username = ?, password = ?, apiKey = ?,
                    fromEmail = ?, fromName = ?, secure = ?, updatedAt = NOW()
                WHERE id = ?
            `, [parsed.provider, parsed.host, parsed.port, parsed.username, passwordToSave, apiKeyToSave || null, parsed.fromEmail, parsed.fromName, secure ? 1 : 0, existing.id]);
        } else {
            await dbTenant(`
                INSERT INTO \`smtp_settings\` (
                    id, provider, host, port, username, password, apiKey, fromEmail, fromName, secure, updatedAt
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
            `, [randomUUID(), parsed.provider, parsed.host, parsed.port, parsed.username, passwordToSave, apiKeyToSave || null, parsed.fromEmail, parsed.fromName, secure ? 1 : 0]);
        }

        const [updRows] = await dbTenant("SELECT * FROM `smtp_settings` LIMIT 1");
        await logActivity("SETTINGS", 0, "UPDATE", "SMTP settings updated");
        return NextResponse.json({
            ...updRows[0],
            password: updRows[0].password ? "********" : "",
            apiKey: updRows[0].apiKey ? "********" : "",
        });
    } catch (error) {
        console.error("Error saving SMTP settings:", error);
        if (error instanceof z.ZodError) {
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        }
        return NextResponse.json({ message: "Error saving settings" }, { status: 500 });
    }
}
