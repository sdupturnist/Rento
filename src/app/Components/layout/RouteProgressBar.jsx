"use client";
import { useNavigationLoading } from "@/app/Components/layout/NavigationLoadingProvider";

export function RouteProgressBar() {
    const loading = useNavigationLoading();

    if (!loading) return null;

    return (
        <div className="fixed top-0 left-0 right-0 z-[9999] h-[3px] overflow-hidden bg-primary/10">
            <div className="h-full w-1/3 rounded-full bg-primary shadow-[0_0_10px] shadow-primary/60 animate-route-progress" />
        </div>
    );
}
