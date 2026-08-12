import { NextResponse } from "next/server";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { dbTenant } from "@/app/lib/db";
import { sendMail } from "@/app/lib/email";
import { format } from "date-fns";
import { logActivity } from "@/app/lib/logger";
import { ensureQuoteSchema } from "@/app/lib/quote-schema";
import { fetchQuoteItems } from "@/app/lib/quote-item-helpers";

export async function POST(request, { params }) {
    const session = await verifySession();
    const canEdit = session ? await verifySessionPermission(session, "Quotes", "Edit") : false;
    if (!session || !canEdit) {
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }
    const id = parseInt((await params).id);
    if (isNaN(id)) {
        return NextResponse.json({ message: "Invalid ID" }, { status: 400 });
    }
    try {
        await ensureQuoteSchema(request);

        const [rows] = await dbTenant(`
            SELECT q.*,
                   c.companyName as customer_companyName, c.email as customer_email,
                   c.address as customer_address, c.phone as customer_phone, c.phoneCountryCode as customer_phoneCountryCode,
                   c.trn as customer_trn,
                   p.name as project_name
            FROM \`quotes\` q
            LEFT JOIN \`customers\` c ON c.id = q.customerId
            LEFT JOIN \`projects\` p ON p.id = q.projectId
            WHERE q.id = ? LIMIT 1
        `, [id]);

        if (!rows || rows.length === 0) {
            return NextResponse.json({ message: "Not found" }, { status: 404 });
        }
        const quote = rows[0];
        if (!quote.customer_email) {
            return NextResponse.json({ message: "Customer has no email" }, { status: 400 });
        }

        const items = await fetchQuoteItems(id);
        quote.items = items || [];
        quote.customer = {
            companyName: quote.customer_companyName,
            email: quote.customer_email,
            address: quote.customer_address || null,
            phone: quote.customer_phone || null,
            phoneCountryCode: quote.customer_phoneCountryCode || "+971",
            trn: quote.customer_trn || null,
        };
        quote.project = quote.project_name ? { name: quote.project_name } : null;

        const [settingsRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
        const companySettings = settingsRows?.[0] || {};

        const [brandingRows] = await dbTenant("SELECT * FROM `branding_settings` LIMIT 1");
        const branding = brandingRows?.[0] || {};
        const appName = branding.appName || "RentO";

        const [senderRows] = await dbTenant("SELECT name, phone FROM `users` WHERE id = ? LIMIT 1", [session.userId]);
        const sender = senderRows?.[0] || {};

        let quoteBuffer = null;
        try {
            const { generateQuotePDFBuffer } = await import("@/app/lib/quote-pdf");
            quoteBuffer = await generateQuotePDFBuffer(quote, companySettings, branding, {
                showOperator: !!quote.showOperatorInPdf,
                groupDetour: !!quote.groupDetourInPdf,
                showInDays: !!quote.showInDaysInPdf,
                showNarration: !!quote.showNarrationInPdf,
            });
        } catch (e) {
            console.error("Failed to generate PDF for quote email:", e);
        }

        const attachments = [];
        if (quoteBuffer) {
            attachments.push({ filename: `${quote.quoteNumber}.pdf`, content: quoteBuffer });
        }

        const appInitials = appName.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
        const logoUrl = companySettings.pdfLogoUrl || branding.logoUrl || "";
        const baseUrl = process.env.APP_BASE_URL || request.nextUrl.origin;
        const absoluteLogoUrl = logoUrl && !/^https?:\/\//i.test(logoUrl) ? `${baseUrl}${logoUrl}` : logoUrl;
        const logoHtml = absoluteLogoUrl
            ? `<img src="${absoluteLogoUrl}" alt="${appName}" style="height:42px; width:auto; object-fit:contain;" />`
            : `<div style="display:flex; align-items:center; gap:10px;"><div style="width:42px; height:42px; border-radius:12px; background:#4f46e5; display:flex; align-items:center; justify-content:center; color:#fff; font-weight:700; font-size:16px;">${appInitials}</div><div style="font-size:18px; font-weight:700; color:#0f172a;">${appName}</div></div>`;

        const validUntilText = quote.validUntil ? ` (valid until ${format(new Date(quote.validUntil), "dd MMM yyyy")})` : "";

        await sendMail({
            to: quote.customer.email,
            subject: `${appName}: Quotation ${quote.quoteNumber}`,
            template: "quote.html",
            variables: {
                LOGO_HTML: logoHtml,
                CUSTOMER_NAME: quote.customer.companyName || "Customer",
                SENDER_NAME: sender.name || "",
                COMPANY_NAME: companySettings.companyName || appName,
                SENDER_PHONE: sender.phone || "",
                VALID_UNTIL_TEXT: validUntilText,
            },
            attachments: attachments.length > 0 ? attachments : undefined,
            fromEmail: session.email,
            fromName: sender.name || undefined,
        });

        // A DRAFT (or EXPORTED — still an un-sent draft that happened to be downloaded
        // once) that gets sent moves to SENT; a quote being re-sent after that (SENT/
        // ACCEPTED/REJECTED) keeps its own status — sending an email isn't itself a status change.
        const statusUpdate = ["DRAFT", "EXPORTED"].includes(quote.status) ? ", status = 'SENT'" : "";
        await dbTenant(`UPDATE \`quotes\` SET sentAt = NOW()${statusUpdate}, updatedAt = NOW() WHERE id = ?`, [id]);
        await logActivity("QUOTE", id, "SENT", `Quote ${quote.quoteNumber} emailed to ${quote.customer.email}`);
        return NextResponse.json({ message: "Quote emailed successfully" });
    } catch (error) {
        console.error("Failed to send quote email:", error);
        return NextResponse.json({ message: error.message || "Failed to send quote" }, { status: 500 });
    }
}
