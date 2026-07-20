"use client";
import { LogoSpinner } from "@/app/Components/layout/LogoSpinner";
import { useNavigationLoading } from "@/app/Components/layout/NavigationLoadingProvider";

export function PageLoadingOverlay() {
    const loading = useNavigationLoading();

    if (!loading) return null;

    return (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-white/60 dark:bg-slate-950/60 backdrop-blur-sm transition-opacity">
            <div className="flex flex-col items-center gap-3 rounded-2xl bg-white/80 dark:bg-slate-900/80 px-6 py-5 shadow-lg border border-border/60">
                <LogoSpinner className="h-8 w-8" />
                <span className="text-sm font-medium text-slate-600 dark:text-slate-300">Loading…</span>
            </div>
        </div>
    );
}
