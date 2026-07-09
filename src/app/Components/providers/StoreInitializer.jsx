"use client";

import { useEffect } from "react";
import { useAppStore } from "@/app/lib/store/useAppStore";
import { usePathname } from "next/navigation";

const PUBLIC_PATHS = ["/login", "/forgot", "/reset-password"];

export default function StoreInitializer() {
    const initialize = useAppStore((state) => state.initialize);
    const refreshExpiry = useAppStore((state) => state.refreshExpiry);
    const pathname = usePathname();
    const isPublicRoute = PUBLIC_PATHS.some((p) => pathname?.startsWith(p));

    useEffect(() => {
        // We only initialize once per session.
        // We don't depend on pathname here to prevent refetching on route change.
        // Skip on public routes (e.g. login) where no session exists yet.
        if (isPublicRoute) return;
        initialize();
    }, [initialize, isPublicRoute]);

    useEffect(() => {
        // Refresh expiry alerts/notifications on route transitions
        if (isPublicRoute) return;
        refreshExpiry();
    }, [pathname, refreshExpiry, isPublicRoute]);

    return null;
}
