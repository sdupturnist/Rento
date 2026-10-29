"use client";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/app/Components/ui/button";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { useOwnerModule } from "./useOwnerModule";

// Wraps the Owners & Suppliers and Owner Payouts pages: when owner management is switched off they explain how to turn it on.
export function OwnerModuleGate({ children }) {
    const { enabled, isLoading } = useOwnerModule();
    const { can } = usePermissions();
    if (isLoading) return <div className="flex items-center justify-center p-12"><Loader2 className="h-6 w-6 animate-spin text-[#fec63b]" /></div>;
    if (!enabled) {
        return (
            <div className="max-w-xl mx-auto rounded-2xl border border-slate-200/60 dark:border-slate-800/60 bg-white/50 dark:bg-slate-900/50 p-8 text-center space-y-3">
                <h2 className="text-lg font-semibold">Owner management is switched off</h2>
                <p className="text-sm text-muted-foreground">Turn on owner management in Settings to manage owners and suppliers, and to calculate and pay third-party vehicle owners.</p>
                {can("Settings", "View") && <Button asChild><Link href="/settings?tab=third-party">Open Settings</Link></Button>}
            </div>
        );
    }
    return children;
}
