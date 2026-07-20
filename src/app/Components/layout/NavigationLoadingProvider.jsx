"use client";
import { createContext, Suspense, useContext, useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const NavigationLoadingContext = createContext(false);

export function useNavigationLoading() {
    return useContext(NavigationLoadingContext);
}

function NavigationLoadingWatcher({ onChange }) {
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        setLoading(false);
    }, [pathname, searchParams]);

    useEffect(() => {
        onChange(loading);
    }, [loading, onChange]);

    useEffect(() => {
        if (!loading) return;
        const timeout = setTimeout(() => setLoading(false), 6000);
        return () => clearTimeout(timeout);
    }, [loading]);

    useEffect(() => {
        const currentUrl = `${pathname}${searchParams?.toString() ? `?${searchParams.toString()}` : ""}`;

        const handleClick = (e) => {
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;

            const anchor = e.target instanceof Element ? e.target.closest("a") : null;
            if (!anchor) return;
            if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;

            const href = anchor.getAttribute("href");
            if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return;

            let url;
            try {
                url = new URL(anchor.href, window.location.href);
            } catch {
                return;
            }
            if (url.origin !== window.location.origin) return;

            const targetUrl = `${url.pathname}${url.search}`;
            if (targetUrl === currentUrl) return;

            setLoading(true);
        };

        document.addEventListener("click", handleClick);
        return () => document.removeEventListener("click", handleClick);
    }, [pathname, searchParams]);

    return null;
}

export function NavigationLoadingProvider({ children }) {
    const [loading, setLoading] = useState(false);

    return (
        <NavigationLoadingContext.Provider value={loading}>
            <Suspense fallback={null}>
                <NavigationLoadingWatcher onChange={setLoading} />
            </Suspense>
            {children}
        </NavigationLoadingContext.Provider>
    );
}
