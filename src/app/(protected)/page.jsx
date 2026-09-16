"use client";
import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { DashboardKPIs } from "@/app/Components/dashboard/DashboardKPIs";
import { DashboardGraphs } from "@/app/Components/dashboard/DashboardGraphs";
import { ExpiryOverview } from "@/app/Components/dashboard/ExpiryOverview";
import { ApprovedUninvoicedTimesheets } from "@/app/Components/dashboard/ApprovedUninvoicedTimesheets";
import { AssignmentsEndingSoon } from "@/app/Components/dashboard/AssignmentsEndingSoon";
import { UpcomingMaintenanceCard } from "@/app/Components/dashboard/UpcomingMaintenanceCard";
import { useQuery } from "@tanstack/react-query";

export default function DashboardPage() {
    const [currentTime, setCurrentTime] = useState(new Date());

    const { data: metricsData, isLoading: loading } = useQuery({
        queryKey: ["dashboard-metrics"],
        queryFn: async () => {
            const res = await fetch("/api/dashboard/metrics");
            if (!res.ok) throw new Error("Failed to fetch");
            const json = await res.json();
            return json.data;
        },
        staleTime: 0,
    });

    useEffect(() => {
        const timer = setInterval(() => {
            setCurrentTime(new Date());
        }, 1000);
        return () => clearInterval(timer);
    }, []);

    const data = metricsData;
    if (loading) {
        return <div className="flex items-center justify-center h-full"><p className="text-muted-foreground animate-pulse">Loading operational overview...</p></div>;
    }
    if (!data)
        return <div className="p-8">Failed to load dashboard data.</div>;

    return (
        <div className="w-full space-y-6 overflow-x-hidden">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground">Dashboard</h1>
                    <p className="text-muted-foreground mt-1">Operational overview: Vehicles, Assignments, and Performance.</p>
                </div>
                <div className="flex items-center flex-wrap sm:flex-nowrap gap-2 text-xs md:text-sm font-medium text-primary bg-accent px-3 py-2 md:px-4 rounded-full border border-primary/15 w-fit">
                    <Clock className="h-4 w-4 shrink-0" />
                    <span className="whitespace-nowrap">{currentTime.toLocaleDateString()}</span>
                    <span className="text-primary/40 shrink-0 hidden sm:inline">•</span>
                    <span className="whitespace-nowrap">{currentTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
            </div>

            <DashboardKPIs metrics={data.kpis} />

            <ApprovedUninvoicedTimesheets />
            <UpcomingMaintenanceCard />
            <AssignmentsEndingSoon data={data.assignmentsEndingSoon} />

            <ExpiryOverview />

            <DashboardGraphs vehicleUtilization={data.graphs.vehicleUtilization} revenueByCustomer={data.graphs.revenueByCustomer} />

        </div>
    );
}
