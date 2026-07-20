"use client";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Info } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/app/Components/ui/tooltip";
import { useSettings } from "@/app/Components/providers/SettingsProvider";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";

function formatAmountShort(val) {
    if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
    if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
    return val.toLocaleString(undefined, { maximumFractionDigits: 0 });
}

export function DashboardGraphs({ vehicleUtilization, revenueByCustomer }) {
    const { currencySymbol } = useSettings();
    const maxUtilization = Math.max(...vehicleUtilization.map(v => v.daysAssigned), 1);
    const maxRevenue = Math.max(...(revenueByCustomer || []).map(r => r.total), 1);

    return (
        <TooltipProvider delayDuration={100}>
            <div className="grid gap-6 md:grid-cols-2 animate-slide-up-fade" style={{ animationDelay: "200ms" }}>
                <Card className="backdrop-blur-sm bg-white/80 dark:bg-slate-800/60 border-slate-200/60 dark:border-slate-700/50 shadow-sm">
                    <CardHeader>
                        <CardTitle className="text-lg font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                            Vehicle Utilization (Next 30 Days)
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <button className="text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300 cursor-help transition-colors shrink-0 p-0.5" type="button">
                                        <Info className="h-4 w-4" />
                                    </button>
                                </TooltipTrigger>
                                <TooltipContent className="max-w-[220px]">
                                    Total number of scheduled assignment days for each vehicle during the next 30 days.
                                </TooltipContent>
                            </Tooltip>
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-4 max-h-[260px] overflow-y-auto md:max-h-none md:overflow-visible pr-2 md:pr-0 scrollbar-thin scrollbar-thumb-slate-200 dark:scrollbar-thumb-slate-700">
                            {vehicleUtilization.length === 0 && <p className="text-slate-400 text-sm">No utilization data.</p>}
                            {vehicleUtilization.slice(0, 8).map((item, index) => (
                                <div key={index} className="flex items-center gap-4 group">
                                    <div className="w-24 text-sm font-semibold text-slate-700 dark:text-slate-300 truncate" title={item.vehicleCode}>{item.vehicleCode}</div>
                                    <div className="flex-1 h-3 bg-slate-100 dark:bg-slate-700/50 rounded-full overflow-hidden">
                                        <div className="h-full bg-gradient-to-r from-indigo-500 to-purple-500 rounded-full transition-all duration-500 group-hover:opacity-90" style={{ width: `${(item.daysAssigned / 30) * 100}%` }} />
                                    </div>
                                    <div className="w-12 text-sm text-right font-medium text-slate-500 dark:text-slate-400">{item.daysAssigned}d</div>
                                </div>
                            ))}
                        </div>
                    </CardContent>
                </Card>

                <Card className="backdrop-blur-sm bg-white/80 dark:bg-slate-800/60 border-slate-200/60 dark:border-slate-700/50 shadow-sm">
                    <CardHeader>
                        <CardTitle className="text-lg font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                            Revenue by Customer (This Month)
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <button className="text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300 cursor-help transition-colors shrink-0 p-0.5" type="button">
                                        <Info className="h-4 w-4" />
                                    </button>
                                </TooltipTrigger>
                                <TooltipContent className="max-w-[220px] text-center">
                                    Total invoiced amount per customer in the current calendar month (excludes cancelled invoices).
                                </TooltipContent>
                            </Tooltip>
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-4 max-h-[260px] overflow-y-auto md:max-h-none md:overflow-visible pr-2 md:pr-0 scrollbar-thin scrollbar-thumb-slate-200 dark:scrollbar-thumb-slate-700">
                            {(!revenueByCustomer || revenueByCustomer.length === 0) && (
                                <p className="text-slate-400 text-sm">No invoices this month.</p>
                            )}
                            {(revenueByCustomer || []).map((item, index) => (
                                <div key={index} className="flex items-center gap-4 group">
                                    <div className="w-32 text-sm font-semibold text-slate-700 dark:text-slate-300 truncate" title={item.customerName}>{item.customerName}</div>
                                    <div className="flex-1 h-3 bg-slate-100 dark:bg-slate-700/50 rounded-full overflow-hidden">
                                        <div className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all duration-500 group-hover:opacity-90" style={{ width: `${(item.total / maxRevenue) * 100}%` }} />
                                    </div>
                                    <div className="w-20 flex items-center justify-end gap-0.5 text-sm font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                                        <CurrencySymbol symbol={currencySymbol} className="text-sm font-medium text-slate-500 dark:text-slate-400" />{formatAmountShort(item.total)}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </CardContent>
                </Card>
            </div>
        </TooltipProvider>
    );
}
