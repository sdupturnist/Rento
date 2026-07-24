import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/app/lib/auth";
import nodemailer from "nodemailer";
import { dbTenant } from "@/app/lib/db";
import { decryptSecret } from "@/app/lib/email";
const smtpSchema = z.object({
    provider: z.enum(["MAILEROO", "BREVO", "SMTP"]).default("SMTP"),
    host: z.string().optional().default(""),
    port: z.string().or(z.number()).optional().transform(val => val ? Number(val) : 0),
    username: z.string().optional().default(""),
    password: z.string().optional().default(""),
    apiKey: z.string().optional().default(""),
    fromEmail: z.string().email("Invalid email address"),
    fromName: z.string().min(1, "Sender name is required"),
    testEmail: z.string().email("Invalid test email address"),
});
export async function POST(request) {
    try {
        const session = await getSession();
        if (!session)
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const body = await request.json();
        const { testEmail, ...config } = smtpSchema.parse(body);

        if (config.provider === "BREVO") {
            if (config.apiKey === "********" || !config.apiKey) {
                const existing = (await dbTenant("SELECT * FROM `smtp_settings` LIMIT 1"))[0][0];
                if (existing?.apiKey) config.apiKey = decryptSecret(existing.apiKey);
            }
            if (!config.apiKey) throw new Error("Brevo API key is required");

            const res = await fetch("https://api.brevo.com/v3/smtp/email", {
                method: "POST",
                headers: { "api-key": config.apiKey, "content-type": "application/json", "accept": "application/json" },
                body: JSON.stringify({
                    sender: { email: config.fromEmail, name: config.fromName },
                    to: [{ email: testEmail }],
                    subject: "Test Email from RentO",
                    htmlContent: "<p>This is a <b>test email</b> to verify your Brevo settings in RentO.</p>",
                }),
            });
            if (!res.ok) {
                const errBody = await res.json().catch(() => ({}));
                throw new Error(errBody.message || `Brevo API error (${res.status})`);
            }
        } else {
            // If password is placeholder or fields missing, pull stored credentials
            if (config.password === "********" || !config.password || !config.host) {
                const existing = (await dbTenant("SELECT * FROM `smtp_settings` LIMIT 1"))[0][0];
                if (existing) {
                    config.host = config.host || existing.host;
                    config.port = config.port || Number(existing.port);
                    config.username = config.username || existing.username;
                    config.fromEmail = config.fromEmail || existing.fromEmail;
                    config.fromName = config.fromName || existing.fromName;
                    config.password = config.password === "********" || !config.password
                        ? (existing.password ? decryptSecret(existing.password) : "")
                        : config.password;
                }
            }
            // Secure (implicit TLS) is only conventional on port 465; STARTTLS on 587 etc. is handled automatically by nodemailer.
            const transporter = nodemailer.createTransport({
                host: config.host,
                port: config.port,
                secure: config.port === 465,
                auth: {
                    user: config.username,
                    pass: config.password,
                },
                family: 4, // Force IPv4 to avoid IPv6 timeout issues
                connectionTimeout: 10000, // 10 seconds timeout
                greetingTimeout: 10000,
            });
            // Verify connection config
            await transporter.verify();
            // Send test email
            await transporter.sendMail({
                from: `"${config.fromName}" <${config.fromEmail}>`,
                to: testEmail,
                subject: "Test Email from RentO",
                text: "This is a test email to verify your SMTP settings in RentO.",
                html: "<p>This is a <b>test email</b> to verify your SMTP settings in RentO.</p>",
            });
        }
        return NextResponse.json({ message: "Test email sent successfully" });
    }
    catch (error) {
        console.error("SMTP Test Error:", error);
        if (error instanceof z.ZodError) {
            return NextResponse.json({
                message: "Validation failed",
                errors: error.errors.map(e => ({ path: e.path.join('.'), message: e.message }))
            }, { status: 400 });
        }
        return NextResponse.json({ message: "Failed to send test email", error: error.message || String(error) }, { status: 400 });
    }
}
