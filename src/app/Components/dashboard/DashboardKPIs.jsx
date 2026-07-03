"use client";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Truck, CalendarCheck, Clock, AlertCircle, TrendingUp, Info } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/app/Components/ui/tooltip";
import { useSettings } from "@/app/Components/providers/SettingsProvider";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";

function formatAmount(val) {
    if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
    if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
    return val.toLocaleString(undefined, { maximumFractionDigits: 0 });
}

export function DashboardKPIs({ metrics }) {
    const { currencySymbol } = useSettings();

    const kpiItems = [
        {
            title: "Active Assignments",
            value: metrics.activeAssignments,
            label: "Ongoing now",
            tooltip: "Assignments that are currently running today.",
            icon: Clock,
            color: "text-amber-600",
            bg: "bg-amber-100 dark:bg-amber-900/30",
            iconColor: "text-amber-600 dark:text-amber-400",
        },
        {
            title: "Pending Approval",
            value: metrics.pendingTimesheets,
            label: "Timesheets in draft",
            tooltip: "Unapproved timesheets currently in Draft or Exported status that require approval.",
            icon: AlertCircle,
            color: "text-rose-600",
            bg: "bg-rose-100 dark:bg-rose-900/30",
            iconColor: "text-rose-600 dark:text-rose-400",
        },
        {
            title: "Revenue This Month",
            value: formatAmount(metrics.revenueThisMonth),
            label: "Invoiced this month",
            tooltip: "Total amount invoiced in the current calendar month (excludes cancelled invoices).",
            icon: TrendingUp,
            color: "text-emerald-600",
            bg: "bg-emerald-100 dark:bg-emerald-900/30",
            iconColor: "text-emerald-600 dark:text-emerald-400",
            isAmount: true,
        },
        {
            title: "Vehicles Available",
            value: metrics.availableVehicles,
            label: "Next 30 days",
            tooltip: "Active vehicles with no scheduled assignment blocks in the next 30 days.",
            icon: Truck,
            color: "text-emerald-600",
            bg: "bg-emerald-100 dark:bg-emerald-900/30",
            iconColor: "text-emerald-600 dark:text-emerald-400",
        },
        {
            title: "Ending This Week",
            value: metrics.endingSoonCount,
            label: "Assignments in 7 days",
            tooltip: "Active assignments whose end date falls within the next 7 days — review for renewal or handover.",
            icon: CalendarCheck,
            color: metrics.endingSoonCount > 0 ? "text-rose-600" : "text-slate-600",
            bg: metrics.endingSoonCount > 0 ? "bg-rose-100 dark:bg-rose-900/30" : "bg-slate-100 dark:bg-slate-800/30",
            iconColor: metrics.endingSoonCount > 0 ? "text-rose-600 dark:text-rose-400" : "text-slate-500 dark:text-slate-400",
        },
    ];

    return (
        <TooltipProvider delayDuration={100}>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5 animate-slide-up-fade" style={{ animationDelay: "0ms" }}>
                {kpiItems.map((item, index) => (
                    <Card key={index} className="backdrop-blur-sm bg-white/80 dark:bg-slate-800/60 border-slate-200/60 dark:border-slate-700/50 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 group">
                        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                            <div className="flex items-center gap-1">
                                <CardTitle className="text-xs font-bold text-slate-600 dark:text-slate-300 leading-tight">{item.title}</CardTitle>
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <button className="text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300 cursor-help transition-colors shrink-0 p-0.5" type="button">
                                            <Info className="h-3.5 w-3.5" />
                                        </button>
                                    </TooltipTrigger>
                                    <TooltipContent className="max-w-[200px] text-center">
                                        {item.tooltip}
                                    </TooltipContent>
                                </Tooltip>
                            </div>
                            <div className={`h-8 w-8 rounded-lg ${item.bg} flex items-center justify-center transition-colors group-hover:bg-opacity-100 shrink-0`}>
                                <item.icon className={`h-4 w-4 ${item.iconColor}`} />
                            </div>
                        </CardHeader>
                        <CardContent className="pt-2">
                            {item.isAmount ? (
                                <div className="mt-1 flex items-center gap-0.5">
                                    <CurrencySymbol symbol={currencySymbol} className="text-xl font-extrabold text-slate-900 dark:text-white" />
                                    <span className="text-2xl font-extrabold text-slate-900 dark:text-white">{item.value}</span>
                                </div>
                            ) : (
                                <div className="text-3xl font-extrabold text-slate-900 dark:text-white mt-1">{item.value}</div>
                            )}
                            <p className="text-[11px] font-medium text-slate-400 dark:text-slate-500 mt-1 leading-tight">{item.label}</p>
                        </CardContent>
                    </Card>
                ))}
            </div>
        </TooltipProvider>
    );
}

