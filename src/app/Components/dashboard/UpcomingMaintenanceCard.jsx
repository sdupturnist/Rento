"use client";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { Badge } from "@/app/Components/ui/badge";
import { Button } from "@/app/Components/ui/button";
import Link from "next/link";
import { Wrench, ArrowRight } from "lucide-react";
import { format } from "date-fns";
import { useAppStore } from "@/app/lib/store/useAppStore";

function DaysDueBadge({ daysLeft }) {
    if (daysLeft < 0) return <Badge className="bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-0 font-semibold">{Math.abs(daysLeft)}d overdue</Badge>;
    if (daysLeft === 0) return <Badge className="bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-0">Today</Badge>;
    if (daysLeft <= 7) return <Badge className="bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-0 font-semibold">{daysLeft}d left</Badge>;
    if (daysLeft <= 14) return <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-0">{daysLeft}d left</Badge>;
    return <Badge variant="outline" className="text-slate-600 border-slate-200 dark:border-slate-700">{daysLeft}d left</Badge>;
}

export function UpcomingMaintenanceCard() {
    const { expiry } = useAppStore();
    const group = expiry?.groups?.find((g) => g.id === "maintenance-upcoming");
    const data = group?.items || [];

    if (data.length === 0) return null;

    return (
        <Card className="animate-slide-up-fade backdrop-blur-sm bg-white/80 dark:bg-slate-800/60 border-slate-200/60 dark:border-slate-700/50 shadow-sm w-full min-w-0 overflow-hidden">
            <CardHeader className="flex flex-col gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-4 overflow-hidden">
                <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base sm:text-lg font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                        <Wrench className="h-5 w-5 text-orange-500 shrink-0" />
                        Upcoming Maintenance
                    </CardTitle>
                </div>
                <Badge className="self-start bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400 border-0">
                    {data.length} {data.length === 1 ? "Vehicle" : "Vehicles"}
                </Badge>
            </CardHeader>
            <CardContent className="p-0">
                {/* Mobile card list */}
                <div className="block md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                    {data.map((item) => (
                        <div key={item.id} className="p-4 space-y-2 hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors">
                            <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <p className="font-semibold text-sm text-slate-800 dark:text-slate-200 truncate">{item.code}</p>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{item.name}</p>
                                </div>
                                <DaysDueBadge daysLeft={item.daysLeft} />
                            </div>
                            <div className="flex items-center justify-between gap-2">
                                <p className="text-xs text-slate-400">Due {format(new Date(item.expiry), "dd MMM yyyy")}</p>
                                <Link href={item.href} className="flex items-center gap-0.5 text-xs font-medium text-primary hover:underline shrink-0">
                                    Schedule<ArrowRight className="h-3 w-3" />
                                </Link>
                            </div>
                        </div>
                    ))}
                </div>

                {/* Desktop table */}
                <div className="hidden md:block overflow-x-auto">
                    <Table>
                        <TableHeader className="bg-slate-50/50 dark:bg-slate-900/20">
                            <TableRow className="border-b border-slate-100 dark:border-slate-700/50 hover:bg-transparent">
                                <TableHead className="font-semibold text-slate-500 dark:text-slate-400">Vehicle</TableHead>
                                <TableHead className="font-semibold text-slate-500 dark:text-slate-400">Maintenance Type</TableHead>
                                <TableHead className="font-semibold text-slate-500 dark:text-slate-400">Next Due</TableHead>
                                <TableHead className="text-right font-semibold text-slate-500 dark:text-slate-400">Remaining</TableHead>
                                <TableHead className="text-right font-semibold text-slate-500 dark:text-slate-400"></TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {data.map((item) => (
                                <TableRow key={item.id} className="border-b border-slate-50 dark:border-slate-800 hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors">
                                    <TableCell className="font-semibold text-slate-700 dark:text-slate-200">{item.code}</TableCell>
                                    <TableCell className="text-slate-600 dark:text-slate-300 text-sm">{item.name}</TableCell>
                                    <TableCell className="text-sm text-slate-600 dark:text-slate-400">{format(new Date(item.expiry), "dd MMM yyyy")}</TableCell>
                                    <TableCell className="text-right"><DaysDueBadge daysLeft={item.daysLeft} /></TableCell>
                                    <TableCell className="text-right">
                                        <Button size="xs" variant="ghost" asChild className="h-7 text-xs px-2 rounded-lg text-slate-500 hover:text-slate-800">
                                            <Link href={item.href} className="flex items-center gap-0.5">
                                                Schedule<ArrowRight className="h-3 w-3" />
                                            </Link>
                                        </Button>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </div>
            </CardContent>
        </Card>
    );
}
