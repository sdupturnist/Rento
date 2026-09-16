"use client";
import Link from "next/link";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { Button } from "@/app/Components/ui/button";

export function MasterConfigNotice({ message, href, actionLabel = "Configure in Settings" }) {
    return (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4">
            <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" />
            <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-amber-900 dark:text-amber-300">Master Configuration Required</p>
                <p className="text-sm text-amber-800/90 dark:text-amber-300/80 mt-0.5">{message}</p>
            </div>
            <Button asChild size="sm" variant="outline" className="shrink-0 border-amber-300 dark:border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/20">
                <Link href={href}>
                    {actionLabel} <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
                </Link>
            </Button>
        </div>
    );
}
