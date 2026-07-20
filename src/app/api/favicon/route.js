import { NextResponse } from "next/server";
import { readFile } from "fs/promises";
import path from "path";
import { getAppBranding } from "@/app/lib/branding-resolver";
import { readFileFromStorage } from "@/app/lib/storage";
import { keyFromUrl } from "@/app/lib/storage/keys";

export const dynamic = "force-dynamic";

export async function GET() {
    try {
        const branding = await getAppBranding();
        const faviconUrl = branding.faviconUrl || "";

        // If branding has an upload path, serve that file directly
        if (faviconUrl.startsWith("/api/uploads/") || faviconUrl.startsWith("/api/storage/")) {
            const key = keyFromUrl(faviconUrl);
            let servedKey = key;
            let fileData = null;

            if (key) {
                try {
                    fileData = await readFileFromStorage(key);
                } catch {
                    // If it fails and we have a legacy scoped key (e.g. "highway/branding/file.png"),
                    // fall back to reading with the first scope segment omitted.
                    const segments = key.split("/");
                    if (segments.length > 2) {
                        const flatKey = segments.slice(1).join("/");
                        try {
                            fileData = await readFileFromStorage(flatKey);
                            servedKey = flatKey;
                        } catch {
                            // Both locations failed
                        }
                    }
                }
            }

            if (fileData) {
                const ext = path.extname(servedKey).toLowerCase();
                const contentType = ext === ".svg" ? "image/svg+xml" : ext === ".png" ? "image/png" : "image/x-icon";
                return new NextResponse(fileData, {
                    status: 200,
                    headers: {
                        "Content-Type": contentType,
                        "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
                    },
                });
            }
        }

        // Default: try several static fallback locations
        const fallbackPaths = [
            path.join(process.cwd(), "public", "favicon-default.ico"),
            path.join(process.cwd(), "public", "favicon.ico"),
            path.join(process.cwd(), "public", "icon.png"),
        ];
        for (const fp of fallbackPaths) {
            try {
                const data = await readFile(fp);
                const ext = path.extname(fp).toLowerCase();
                const contentType = ext === ".png" ? "image/png" : "image/x-icon";
                return new NextResponse(data, {
                    status: 200,
                    headers: {
                        "Content-Type": contentType,
                        "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
                    },
                });
            } catch {
                // try next fallback
            }
        }

        // Ultimate fallback: minimal valid 1×1 transparent ICO (never fails)
        // ICO header (6) + ICONDIRENTRY (16) + BITMAPINFOHEADER (40) + pixel data (4+4) = 70 bytes
        const icoBytes = Buffer.from([
            0x00,0x00,0x01,0x00,0x01,0x00,                          // ICO header
            0x01,0x01,0x00,0x00,0x01,0x00,0x20,0x00,                // dir entry part 1
            0x30,0x00,0x00,0x00,0x16,0x00,0x00,0x00,                // dir entry part 2 (48 bytes, offset 22)
            0x28,0x00,0x00,0x00,0x01,0x00,0x00,0x00,0x02,0x00,0x00,0x00, // BITMAPINFOHEADER
            0x01,0x00,0x20,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,
            0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,
            0x00,0x00,0x00,0x00,
            0x00,0x00,0x00,0x00,                                     // XOR mask (1 px BGRA transparent)
            0x00,0x00,0x00,0x00,                                     // AND mask
        ]);
        return new NextResponse(icoBytes, {
            status: 200,
            headers: {
                "Content-Type": "image/x-icon",
                "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
            },
        });
    } catch {
        return new NextResponse(null, { status: 404 });
    }
}
