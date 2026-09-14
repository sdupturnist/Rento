"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { Button } from "@/app/Components/ui/button";
import { Badge } from "@/app/Components/ui/badge";
import Link from "next/link";
import { format, differenceInDays } from "date-fns";
import { FileSpreadsheet, Plus, ArrowRight } from "lucide-react";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { TimesheetQuickViewDialog } from "@/app/Components/timesheets/TimesheetQuickViewDialog";

function ApprovalAgoBadge({ approvedAt }) {
    if (!approvedAt) return <span className="text-slate-400">—</span>;
    const days = differenceInDays(new Date(), new Date(approvedAt));
    if (days === 0) return <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border-0 hover:bg-emerald-100 dark:hover:bg-emerald-900/30">Today</Badge>;
    if (days >= 30) return <Badge className="bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400 border-0 hover:bg-rose-100 dark:hover:bg-rose-900/30 font-semibold">{days} days ago</Badge>;
    if (days >= 14) return <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-0 hover:bg-amber-100 dark:hover:bg-amber-900/30 font-medium">{days} days ago</Badge>;
    return <Badge className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-0 hover:bg-slate-100 dark:hover:bg-slate-800">{days === 1 ? "1 day ago" : `${days} days ago`}</Badge>;
}

export function ApprovedUninvoicedTimesheets() {
    const { can } = usePermissions();
    const canViewTimesheets = can("Timesheet", "View");
    const canCreateInvoice = can("Invoices", "Add");
    const [quickViewTimesheetId, setQuickViewTimesheetId] = useState(null);

    const { data: timesheets = [], isLoading } = useQuery({
        queryKey: ["uninvoiced-timesheets"],
        queryFn: async () => {
            const res = await fetch("/api/timesheets?uninvoiced=true");
            if (!res.ok) throw new Error("Failed to fetch pending timesheets");
            return res.json();
        },
        enabled: canViewTimesheets,
        staleTime: 0,
    });

    if (!canViewTimesheets) return null;

    return (
        <>
        <Card className="animate-slide-up-fade backdrop-blur-sm bg-white/80 dark:bg-slate-800/60 border-slate-200/60 dark:border-slate-700/50 shadow-sm w-full min-w-0 overflow-hidden" style={{ animationDelay: "200ms" }}>
            <CardHeader className="flex flex-col gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-4 overflow-hidden">
                <CardTitle className="text-base sm:text-lg font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                    <FileSpreadsheet className="h-5 w-5 text-indigo-500 shrink-0" />
                    Approved Timesheets (Pending Invoicing)
                </CardTitle>
                <Badge className="self-start bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400 border-0">
                    {timesheets.length} Pending
                </Badge>
            </CardHeader>
            <CardContent className="p-0">
                {/* ── Mobile card list (< md) ── */}
                <div className="block md:hidden">
                    {isLoading ? (
                        <div className="py-8 text-center text-slate-400 text-sm">Loading timesheets...</div>
                    ) : timesheets.length === 0 ? (
                        <div className="py-8 text-center text-slate-400 text-sm italic">
                            No approved timesheets are currently pending invoicing.
                        </div>
                    ) : (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800">
                            {timesheets.map((ts) => (
                                <div key={ts.id} className="p-4 space-y-2 hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors">
                                    <div className="flex items-start justify-between gap-2">
                                        <button type="button" onClick={() => setQuickViewTimesheetId(ts.id)} className="font-semibold text-sm text-primary hover:underline">
                                            {ts.timesheetCode}
                                        </button>
                                        <ApprovalAgoBadge approvedAt={ts.approvedAt} />
                                    </div>
                                    <div className="text-sm text-slate-700 dark:text-slate-300 font-medium">{ts.customer?.companyName || "—"}</div>
                                    <div className="text-xs text-slate-500 dark:text-slate-400">{ts.project?.name || "—"}</div>
                                    <div className="text-xs text-slate-500 dark:text-slate-400">
                                        {format(new Date(ts.periodStart), "dd MMM yyyy")} → {format(new Date(ts.periodEnd), "dd MMM yyyy")}
                                    </div>
                                    <div className="flex items-center justify-between pt-1">
                                        <span className="text-sm font-medium text-slate-700 dark:text-slate-200">
                                            {ts.totalHours?.toFixed(1) || "0.0"} hrs
                                        </span>
                                        <div className="flex gap-2">
                                            {canCreateInvoice && (
                                                <Button size="xs" variant="outline" asChild className="h-7 text-xs px-2.5 rounded-lg border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700 dark:border-emerald-900/50 dark:hover:bg-emerald-900/20 dark:hover:text-emerald-400">
                                                    <Link href={`/invoices/new?timesheetId=${ts.id}`} className="flex items-center gap-1">
                                                        <Plus className="h-3 w-3" />
                                                        Invoice
                                                    </Link>
                                                </Button>
                                            )}
                                            <Button size="xs" variant="ghost" onClick={() => setQuickViewTimesheetId(ts.id)} className="h-7 text-xs px-2 rounded-lg text-slate-500 hover:text-slate-800 flex items-center gap-0.5">
                                                View<ArrowRight className="h-3 w-3" />
                                            </Button>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* ── Desktop table (≥ md) ── */}
                <div className="hidden md:block overflow-x-auto">
                    <Table>
                        <TableHeader className="bg-slate-50/50 dark:bg-slate-900/20">
                            <TableRow className="border-b border-slate-100 dark:border-slate-700/50 hover:bg-transparent">
                                <TableHead className="font-semibold text-slate-500 dark:text-slate-400">Timesheet Code</TableHead>
                                <TableHead className="font-semibold text-slate-500 dark:text-slate-400">Customer</TableHead>
                                <TableHead className="font-semibold text-slate-500 dark:text-slate-400">Project</TableHead>
                                <TableHead className="font-semibold text-slate-500 dark:text-slate-400">Period</TableHead>
                                <TableHead className="font-semibold text-slate-500 dark:text-slate-400">Approved Ago</TableHead>
                                <TableHead className="font-semibold text-slate-500 dark:text-slate-400 text-right">Total Hours</TableHead>
                                <TableHead className="font-semibold text-slate-500 dark:text-slate-400 text-right">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {isLoading ? (
                                <TableRow>
                                    <TableCell colSpan={7} className="text-center py-8 text-slate-400">
                                        Loading timesheets...
                                    </TableCell>
                                </TableRow>
                            ) : timesheets.length === 0 ? (
                                <TableRow>
                                    <TableCell colSpan={7} className="text-center py-8 text-slate-400 italic">
                                        No approved timesheets are currently pending invoicing.
                                    </TableCell>
                                </TableRow>
                            ) : (
                                timesheets.map((ts) => (
                                    <TableRow key={ts.id} className="border-b border-slate-50 dark:border-slate-800 hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors">
                                        <TableCell className="font-semibold text-slate-700 dark:text-slate-200">
                                            <button type="button" onClick={() => setQuickViewTimesheetId(ts.id)} className="text-primary hover:underline">
                                                {ts.timesheetCode}
                                            </button>
                                        </TableCell>
                                        <TableCell className="text-slate-700 dark:text-slate-300">
                                            {ts.customer?.companyName || "—"}
                                        </TableCell>
                                        <TableCell className="text-slate-600 dark:text-slate-400">
                                            {ts.project?.name || "—"}
                                        </TableCell>
                                        <TableCell className="text-sm text-slate-600 dark:text-slate-400">
                                            {format(new Date(ts.periodStart), "dd MMM yyyy")} &rarr; {format(new Date(ts.periodEnd), "dd MMM yyyy")}
                                        </TableCell>
                                        <TableCell className="text-sm text-slate-600 dark:text-slate-400">
                                            <ApprovalAgoBadge approvedAt={ts.approvedAt} />
                                        </TableCell>
                                        <TableCell className="text-right text-slate-700 dark:text-slate-200 font-medium">
                                            {ts.totalHours?.toFixed(1) || "0.0"} hrs
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end gap-2">
                                                {canCreateInvoice && (
                                                    <Button size="xs" variant="outline" asChild className="h-7 text-xs px-2.5 rounded-lg border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700 dark:border-emerald-900/50 dark:hover:bg-emerald-900/20 dark:hover:text-emerald-400">
                                                        <Link href={`/invoices/new?timesheetId=${ts.id}`} className="flex items-center gap-1">
                                                            <Plus className="h-3 w-3" />
                                                            Create Invoice
                                                        </Link>
                                                    </Button>
                                                )}
                                                <Button size="xs" variant="ghost" onClick={() => setQuickViewTimesheetId(ts.id)} className="h-7 text-xs px-2 rounded-lg text-slate-500 hover:text-slate-800 flex items-center gap-0.5">
                                                    View
                                                    <ArrowRight className="h-3 w-3" />
                                                </Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))
                            )}
                        </TableBody>
                    </Table>
                </div>
            </CardContent>
        </Card>
        <TimesheetQuickViewDialog
            timesheetId={quickViewTimesheetId}
            open={!!quickViewTimesheetId}
            onOpenChange={(open) => !open && setQuickViewTimesheetId(null)}
        />
        </>
    );
}
