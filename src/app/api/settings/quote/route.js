import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { canReadSettings } from "@/app/lib/settings-read-access";
import { logActivity } from "@/app/lib/logger";
import { ensureQuoteSchema } from "@/app/lib/quote-schema";
import { quoteSettingsSchema, firstIssueMessage } from "@/app/lib/settings-validation";
import { ZodError } from "zod";

const defaults = {
    codePrefix: "QUO",
    startingNumber: 1,
    numberPadding: 5,
    defaultValidityDays: 30,
    defaultTerms: "",
    defaultShowOperatorInPdf: false,
    defaultGroupDetourInPdf: false,
    defaultShowInDaysInPdf: false,
    defaultShowNarrationInPdf: true,
};

export async function GET(request) {
    const session = await verifySession();
    const canView = session ? await canReadSettings(session, "quote") : false;
    if (!session || !canView) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
        await ensureQuoteSchema(request);
        const [rows] = await dbTenant("SELECT * FROM `quote_settings` LIMIT 1");
        const settings = rows?.[0];
        if (!settings) return NextResponse.json(defaults);
        return NextResponse.json(settings);
    } catch (error) {
        console.error("Failed to fetch quote settings:", error);
        return NextResponse.json({ error: "Failed to fetch quote settings" }, { status: 500 });
    }
}

export async function PUT(request) {
    const session = await verifySession();
    const canEdit = session ? await verifySessionPermission(session, "Settings", "Edit") : false;
    if (!session || !canEdit) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
        await ensureQuoteSchema(request);
        const body = await request.json();
        const {
            codePrefix, startingNumber, numberPadding, defaultValidityDays, defaultTerms,
            defaultShowOperatorInPdf, defaultGroupDetourInPdf, defaultShowInDaysInPdf, defaultShowNarrationInPdf,
        } = quoteSettingsSchema.parse(body);

        const [existingRows] = await dbTenant("SELECT id FROM `quote_settings` LIMIT 1");
        const existing = existingRows?.[0];

        const values = [
            codePrefix, startingNumber, numberPadding, defaultValidityDays,
            defaultTerms || null,
            defaultShowOperatorInPdf ? 1 : 0, defaultGroupDetourInPdf ? 1 : 0, defaultShowInDaysInPdf ? 1 : 0,
            defaultShowNarrationInPdf ? 1 : 0,
        ];

        if (existing) {
            await dbTenant(`
                UPDATE \`quote_settings\` SET
                    codePrefix = ?, startingNumber = ?, numberPadding = ?, defaultValidityDays = ?,
                    defaultTerms = ?,
                    defaultShowOperatorInPdf = ?, defaultGroupDetourInPdf = ?, defaultShowInDaysInPdf = ?, defaultShowNarrationInPdf = ?,
                    updatedAt = NOW()
                WHERE id = ?
            `, [...values, existing.id]);
        } else {
            await dbTenant(`
                INSERT INTO \`quote_settings\` (
                    codePrefix, startingNumber, numberPadding, defaultValidityDays,
                    defaultTerms,
                    defaultShowOperatorInPdf, defaultGroupDetourInPdf, defaultShowInDaysInPdf, defaultShowNarrationInPdf,
                    updatedAt
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
            `, values);
        }

        const [updRows] = await dbTenant("SELECT * FROM `quote_settings` LIMIT 1");
        await logActivity("SETTINGS", 0, "UPDATE", "Quote settings updated");
        return NextResponse.json(updRows[0]);
    } catch (error) {
        if (error instanceof ZodError) return NextResponse.json({ error: firstIssueMessage(error.issues), message: firstIssueMessage(error.issues), errors: error.issues }, { status: 400 });
        console.error("Failed to update quote settings:", error);
        return NextResponse.json({ error: "Failed to update quote settings" }, { status: 500 });
    }
}
