"use client";
import { useQuery } from "@tanstack/react-query";

// Is owner management switched on (Settings > Third-Party Owners)? Unknown / loading reads as off.
export function useOwnerModule() {
    const { data, isLoading } = useQuery({
        queryKey: ["owner-module"],
        queryFn: async () => {
            const res = await fetch("/api/settings/owner-module");
            return res.ok ? res.json() : { enabled: false };
        },
        staleTime: 60 * 1000,
    });
    return { enabled: !!data?.enabled, isLoading };
}
