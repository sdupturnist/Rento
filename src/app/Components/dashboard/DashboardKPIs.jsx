"use client";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Truck, Users, CalendarCheck, Clock, CheckCircle, AlertCircle, Info } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/app/Components/ui/tooltip";
export function DashboardKPIs({ metrics }) {
    const kpiItems = [
        { 
            title: "Total Vehicles", 
            value: metrics.totalVehicles, 
            label: "Fleet size", 
            tooltip: "Total count of active, healthy, under-maintenance, or expired-registration vehicles in your fleet.",
            icon: Truck, 
            color: "text-indigo-600", 
            bg: "bg-indigo-100 dark:bg-indigo-900/30", 
            iconColor: "text-indigo-600 dark:text-indigo-400" 
        },
        { 
            title: "Vehicle Available (30d)", 
            value: metrics.availableVehicles, 
            label: "Next 30 days", 
            tooltip: "Active vehicles that are completely unassigned and have no scheduled blocks over the next 30 days.",
            icon: CheckCircle, 
            color: "text-emerald-600", 
            bg: "bg-emerald-100 dark:bg-emerald-900/30", 
            iconColor: "text-emerald-600 dark:text-emerald-400" 
        },
        { 
            title: "Total Assignments", 
            value: metrics.assignedVehicles, 
            label: "Current month", 
            tooltip: "Number of active assignments whose dates overlap with the current calendar month.",
            icon: CalendarCheck, 
            color: "text-blue-600", 
            bg: "bg-blue-100 dark:bg-blue-900/30", 
            iconColor: "text-blue-600 dark:text-blue-400" 
        },
        { 
            title: "Available Operator (30d)", 
            value: metrics.activeOperators, 
            label: "Next 30 days", 
            tooltip: "Active operators who are completely unassigned and have no scheduled blocks over the next 30 days.",
            icon: Users, 
            color: "text-violet-600", 
            bg: "bg-violet-100 dark:bg-violet-900/30", 
            iconColor: "text-violet-600 dark:text-violet-400" 
        },
        { 
            title: "Active Assignments", 
            value: metrics.activeAssignments, 
            label: "Ongoing now", 
            tooltip: "Assignments that are currently running today (start date is today or earlier, end date is today or later).",
            icon: Clock, 
            color: "text-amber-600", 
            bg: "bg-amber-100 dark:bg-amber-900/30", 
            iconColor: "text-amber-600 dark:text-amber-400" 
        },
        { 
            title: "Pending Timesheets", 
            value: metrics.pendingTimesheets, 
            label: "Draft / Outdated", 
            tooltip: "Unapproved timesheets currently in Draft or Exported status.",
            icon: AlertCircle, 
            color: "text-rose-600", 
            bg: "bg-rose-100 dark:bg-rose-900/30", 
            iconColor: "text-rose-600 dark:text-rose-400" 
        },
    ];
    return (
        <TooltipProvider delayDuration={100}>
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 animate-slide-up-fade" style={{ animationDelay: "0ms" }}>
                {kpiItems.map((item, index) => (<Card key={index} className="backdrop-blur-sm bg-white/80 dark:bg-slate-800/60 border-slate-200/60 dark:border-slate-700/50 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 group">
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
                        <div className="text-3xl font-extrabold text-slate-900 dark:text-white mt-1">{item.value}</div>
                        <p className="text-[11px] font-medium text-slate-400 dark:text-slate-500 mt-1 leading-tight">{item.label}</p>
                    </CardContent>
                </Card>))}
            </div>
        </TooltipProvider>
    );
}
