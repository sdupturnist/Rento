import "./globals.css";
import { Toaster } from "@/app/Components/ui/sonner";
import { unstable_noStore as noStore } from "next/cache";
import { cookies } from "next/headers";
import { getAppBranding } from "@/app/lib/branding-resolver";
import { SettingsProvider } from "@/app/Components/providers/SettingsProvider";
import { Inter } from "next/font/google";

export async function generateMetadata() {
    noStore();
    try {
        const branding = await getAppBranding();
        return {
            title: branding.seoTitle,
            description: branding.seoDescription,
            icons: {
                icon: [{ url: "/api/favicon" }],
                shortcut: [{ url: "/api/favicon" }],
                apple: [{ url: "/api/favicon" }],
            },
        };
    } catch {
        return { title: "", description: "" };
    }
}

const inter = Inter({ subsets: ["latin"] });

import QueryProvider from "@/app/Components/providers/QueryProvider";
import StoreInitializer from "@/app/Components/providers/StoreInitializer";

export default async function RootLayout({ children }) {
    let primaryColor = null;
    const theme = (await cookies()).get("theme")?.value === "dark" ? "dark" : "light";

    try {
        const branding = await getAppBranding();
        const raw = branding.primaryColor;
        // Only allow valid CSS colors (hex, rgb, hsl, named) — no semicolons or braces
        if (raw && /^[a-zA-Z0-9#(),%. -]+$/.test(raw) && !raw.includes(";") && !raw.includes("{")) {
            primaryColor = raw;
        }
    } catch {
        // Safe fallback
    }

    return (
        <html lang="en" className={theme} suppressHydrationWarning>
            <head />
            <body className={inter.className} suppressHydrationWarning>
                {primaryColor && (
                    <style dangerouslySetInnerHTML={{ __html: `:root { --primary: ${primaryColor}; --ring: ${primaryColor}; }` }} />
                )}
                <QueryProvider>
                    <StoreInitializer />
                    <SettingsProvider>
                        {children}
                        <Toaster position="top-right" />
                    </SettingsProvider>
                </QueryProvider>
            </body>
        </html>
    );
}
