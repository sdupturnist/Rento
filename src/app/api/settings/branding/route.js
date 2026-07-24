import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { deleteFilesByUrl } from "@/app/lib/storage";

export async function GET() {
    try {
        const [rows] = await dbTenant(
            "SELECT appName, slogan, loginBrandName, logoUrl, faviconUrl, primaryColor, metaTitle, metaDescription FROM `branding_settings` LIMIT 1"
        );
        return NextResponse.json(rows?.[0] || {});
    } catch (error) {
        return NextResponse.json({ message: "Failed to fetch branding settings" }, { status: 500 });
    }
}

export async function POST(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Settings", "Edit");
        if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const data = await request.json();
        const [rows] = await dbTenant("SELECT id, logoUrl, faviconUrl FROM `branding_settings` LIMIT 1");
        const existing = rows?.[0];

        if (existing) {
            const finalLogoUrl = data.logoUrl || null;
            const finalFaviconUrl = data.faviconUrl || null;

            await dbTenant(`
                UPDATE \`branding_settings\` SET
                    appName = ?, slogan = ?, loginBrandName = ?,
                    logoUrl = ?, faviconUrl = ?, primaryColor = ?,
                    metaTitle = ?, metaDescription = ?, updatedAt = NOW()
                WHERE id = ?
            `, [
                data.appName || null, data.slogan || null, data.loginBrandName || null,
                finalLogoUrl, finalFaviconUrl, data.primaryColor || null,
                data.metaTitle || null, data.metaDescription || null,
                existing.id,
            ]);

            const replacedUrls = [
                existing.logoUrl && existing.logoUrl !== finalLogoUrl ? existing.logoUrl : null,
                existing.faviconUrl && existing.faviconUrl !== finalFaviconUrl ? existing.faviconUrl : null,
            ].filter(Boolean);
            if (replacedUrls.length > 0) {
                await deleteFilesByUrl(replacedUrls);
            }
        } else {
            await dbTenant(`
                INSERT INTO \`branding_settings\`
                    (appName, slogan, loginBrandName, logoUrl, faviconUrl, primaryColor, metaTitle, metaDescription, updatedAt)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())
            `, [
                data.appName || null, data.slogan || null, data.loginBrandName || null,
                data.logoUrl || null, data.faviconUrl || null, data.primaryColor || null,
                data.metaTitle || null, data.metaDescription || null,
            ]);
        }

        const [updRows] = await dbTenant(
            "SELECT appName, slogan, loginBrandName, logoUrl, faviconUrl, primaryColor, metaTitle, metaDescription FROM `branding_settings` LIMIT 1"
        );
        await logActivity("SETTINGS", 0, "UPDATE", "Branding settings updated");
        return NextResponse.json(updRows[0]);
    } catch (error) {
        console.error("Error saving branding settings:", error);
        return NextResponse.json({ message: "Failed to update branding settings" }, { status: 500 });
    }
}
