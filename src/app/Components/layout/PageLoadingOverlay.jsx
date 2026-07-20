"use client";
import { Loader2 } from "lucide-react";
import { useNavigationLoading } from "@/app/Components/layout/NavigationLoadingProvider";

export function PageLoadingOverlay() {
    const loading = useNavigationLoading();

    if (!loading) return null;

    return (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-white/60 dark:bg-slate-950/60 backdrop-blur-sm transition-opacity">
            <div className="flex flex-col items-center gap-3 rounded-2xl bg-white/80 dark:bg-slate-900/80 px-6 py-5 shadow-lg border border-border/60">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
                <span className="text-sm font-medium text-slate-600 dark:text-slate-300">Loading…</span>
            </div>
        </div>
    );
}
