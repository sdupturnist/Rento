"use client";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { Badge } from "@/app/Components/ui/badge";
import { Button } from "@/app/Components/ui/button";
import Link from "next/link";
import { CalendarX, ArrowRight, CheckCircle2 } from "lucide-react";
import { format } from "date-fns";
import { truncateString } from "@/app/lib/utils";
import { AssignmentQuickViewDialog } from "@/app/Components/assignments/AssignmentQuickViewDialog";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";

function DaysRemainingBadge({ days }) {
    if (days <= 0) return <Badge className="bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-0">Today</Badge>;
    if (days <= 2) return <Badge className="bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-0 font-semibold">{days}d left</Badge>;
    if (days <= 4) return <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-0">{days}d left</Badge>;
    return <Badge variant="outline" className="text-slate-600 border-slate-200 dark:border-slate-700">{days}d left</Badge>;
}

export function AssignmentsEndingSoon({ data = [] }) {
    const [quickViewAssignmentId, setQuickViewAssignmentId] = useState(null);
    const { can } = usePermissions();
    // /api/dashboard/metrics only checks a coarse "Dashboard: View" permission, not this card's
    // own module — matches the client-side gate ApprovedUninvoicedTimesheets.jsx already has, so
    // a user without Assignment visibility doesn't get this card (or its quick-view popup, which
    // surfaces attachment download links) just for having generic dashboard access.
    if (!can("Assignment", "List View")) return null;
    return (
        <>
        <Card className="animate-slide-up-fade backdrop-blur-sm bg-white/80 dark:bg-slate-800/60 border-slate-200/60 dark:border-slate-700/50 shadow-sm w-full min-w-0 overflow-hidden" style={{ animationDelay: "200ms" }}>
            <CardHeader className="flex flex-col gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-4 overflow-hidden">
                <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base sm:text-lg font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                        <CalendarX className="h-5 w-5 text-rose-500 shrink-0" />
                        Assignment Ending This Week
                    </CardTitle>
                    <Button variant="outline" size="sm" asChild className="rounded-lg hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-900/20 border-slate-200 dark:border-slate-700 shrink-0">
                        <Link href="/assignments">View All</Link>
                    </Button>
                </div>
                <Badge className="self-start bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400 border-0">
                    {data.length} {data.length === 1 ? "Assignment" : "Assignments"}
                </Badge>
            </CardHeader>
            <CardContent className="p-0">
                {data.length === 0 ? (
                    <div className="py-10 flex flex-col items-center justify-center gap-2 text-center">
                        <CheckCircle2 className="h-8 w-8 text-emerald-500" />
                        <p className="text-sm text-slate-500 dark:text-slate-400 italic">No assignments ending in the next 7 days.</p>
                    </div>
                ) : (
                    <>
                        {/* Mobile card list */}
                        <div className="block md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                            {data.map((a) => (
                                <div key={a.id} className="p-4 space-y-2 hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors">
                                    <div className="flex items-start justify-between gap-2">
                                        <button type="button" onClick={() => setQuickViewAssignmentId(a.id)} className="font-semibold text-sm text-primary hover:underline">
                                            {a.assignmentCode}
                                        </button>
                                        <DaysRemainingBadge days={a.daysRemaining} />
                                    </div>
                                    {a.isInternal ? (
                                        <p className="text-sm font-semibold text-indigo-600 dark:text-indigo-400 italic">Internal Assignment</p>
                                    ) : (
                                        <>
                                            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">{a.customerName || "—"}</p>
                                            <p className="text-xs text-slate-500 dark:text-slate-400">{a.projectName || "—"}</p>
                                        </>
                                    )}
                                    <p className="text-xs text-slate-400">Ends {format(new Date(a.endDate), "dd MMM yyyy")}</p>
                                </div>
                            ))}
                        </div>

                        {/* Desktop table */}
                        <div className="hidden md:block overflow-x-auto">
                            <Table>
                                <TableHeader className="bg-slate-50/50 dark:bg-slate-900/20">
                                    <TableRow className="border-b border-slate-100 dark:border-slate-700/50 hover:bg-transparent">
                                        <TableHead className="font-semibold text-slate-500 dark:text-slate-400">Assignment</TableHead>
                                        <TableHead className="font-semibold text-slate-500 dark:text-slate-400">Customer</TableHead>
                                        <TableHead className="font-semibold text-slate-500 dark:text-slate-400">Project</TableHead>
                                        <TableHead className="font-semibold text-slate-500 dark:text-slate-400">End Date</TableHead>
                                        <TableHead className="text-right font-semibold text-slate-500 dark:text-slate-400">Remaining</TableHead>
                                        <TableHead className="text-right font-semibold text-slate-500 dark:text-slate-400"></TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {data.map((a) => (
                                        <TableRow key={a.id} className="border-b border-slate-50 dark:border-slate-800 hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors">
                                            <TableCell className="font-semibold text-slate-700 dark:text-slate-200">
                                                <button type="button" onClick={() => setQuickViewAssignmentId(a.id)} className="text-primary hover:underline">
                                                    {a.assignmentCode}
                                                </button>
                                            </TableCell>
                                            <TableCell className="text-slate-700 dark:text-slate-300">
                                                {a.isInternal ? (
                                                    <span className="font-semibold text-indigo-600 dark:text-indigo-400 italic text-sm">Internal</span>
                                                ) : (
                                                    truncateString(a.customerName, 22) || "—"
                                                )}
                                            </TableCell>
                                            <TableCell className="text-slate-500 dark:text-slate-400 text-sm">
                                                {a.isInternal ? "—" : (truncateString(a.projectName, 22) || "—")}
                                            </TableCell>
                                            <TableCell className="text-sm text-slate-600 dark:text-slate-400">
                                                {format(new Date(a.endDate), "dd MMM yyyy")}
                                            </TableCell>
                                            <TableCell className="text-right">
                                                <DaysRemainingBadge days={a.daysRemaining} />
                                            </TableCell>
                                            <TableCell className="text-right">
                                                <Button size="xs" variant="ghost" onClick={() => setQuickViewAssignmentId(a.id)} className="h-7 text-xs px-2 rounded-lg text-slate-500 hover:text-slate-800 flex items-center gap-0.5">
                                                    View<ArrowRight className="h-3 w-3" />
                                                </Button>
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    </>
                )}
            </CardContent>
        </Card>
        <AssignmentQuickViewDialog
            assignmentId={quickViewAssignmentId}
            open={!!quickViewAssignmentId}
            onOpenChange={(open) => !open && setQuickViewAssignmentId(null)}
        />
        </>
    );
}
