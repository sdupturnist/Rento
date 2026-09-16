"use client";
import { truncateString } from "@/app/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { Badge } from "@/app/Components/ui/badge";
import { Button } from "@/app/Components/ui/button";
import Link from "next/link";
import { Info } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/app/Components/ui/tooltip";

export function VehicleAssignmentSnapshot({ data }) {
    return (
        <TooltipProvider delayDuration={100}>
            <Card className="animate-slide-up-fade shadow-xs w-full overflow-hidden" style={{ animationDelay: "300ms" }}>
                <CardHeader className="flex flex-row items-center justify-between border-b border-border pb-4">
                    <CardTitle className="text-lg font-bold text-foreground flex items-center gap-1.5">
                        Vehicle Assignment Snapshot
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <button className="text-muted-foreground/60 hover:text-muted-foreground cursor-help transition-colors shrink-0 p-0.5" type="button">
                                    <Info className="h-4 w-4" />
                                </button>
                            </TooltipTrigger>
                            <TooltipContent className="max-w-[240px] text-center">
                                Overview of the entire active fleet (14 vehicles). Displays if a vehicle is currently assigned to a project today, or if it is currently available (Unassigned) today.
                            </TooltipContent>
                        </Tooltip>
                    </CardTitle>
                    <Button variant="outline" size="sm" asChild className="rounded-lg hover:bg-accent hover:text-primary border-input">
                        <Link href="/assignments">View All</Link>
                    </Button>
                </CardHeader>
                <CardContent className="p-0">
                    {/* ── Mobile card list (< md) ── */}
                    <div className="block md:hidden divide-y divide-border">
                        {data.length === 0 ? (
                            <div className="py-8 text-center text-muted-foreground text-sm">No active vehicles found.</div>
                        ) : data.map((item) => (
                            <div key={item.id} className="p-4 space-y-2 hover:bg-muted/50 transition-colors">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-foreground text-sm">{item.vehicleCode}</span>
                                    <Badge
                                        variant={item.status === 'ACTIVE' ? 'default' : 'secondary'}
                                        className={item.status === 'ACTIVE'
                                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 hover:bg-emerald-200 border-0"
                                            : "bg-muted text-muted-foreground"}
                                    >
                                        {item.status}
                                    </Badge>
                                </div>
                                <div className="text-xs text-muted-foreground">{item.type}</div>
                                <div className="text-sm">
                                    {item.assignment ? (
                                        item.assignment.isInternal ? (
                                            <span className="font-semibold text-primary italic text-sm">Internal Assignment</span>
                                        ) : (
                                            <div>
                                                <span className="font-medium text-foreground text-sm">{truncateString(item.assignment.customerName, 28) || "—"}</span>
                                                <div className="text-xs text-muted-foreground">{truncateString(item.assignment.projectName, 28) || "—"}</div>
                                            </div>
                                        )
                                    ) : <span className="text-muted-foreground italic text-sm">Unassigned</span>}
                                </div>
                                {item.assignment && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs text-muted-foreground">
                                            {new Date(item.assignment.startDate).toLocaleDateString()} → {new Date(item.assignment.endDate).toLocaleDateString()}
                                        </span>
                                        {item.daysRemaining !== undefined && item.daysRemaining > 0 && (
                                            <Badge variant="outline" className={item.daysRemaining < 5 ? "text-rose-700 border-rose-200 bg-rose-50 dark:bg-rose-500/15 dark:text-rose-400 dark:border-rose-500/25" : "text-muted-foreground border-border"}>
                                                {item.daysRemaining} days
                                            </Badge>
                                        )}
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>

                    {/* ── Desktop table (≥ md) ── */}
                    <div className="hidden md:block overflow-x-auto">
                        <Table>
                            <TableHeader className="bg-muted/40">
                                <TableRow className="border-b border-border hover:bg-transparent">
                                    <TableHead className="font-semibold text-muted-foreground">Vehicle</TableHead>
                                    <TableHead className="font-semibold text-muted-foreground">Type</TableHead>
                                    <TableHead className="font-semibold text-muted-foreground">Status</TableHead>
                                    <TableHead className="font-semibold text-muted-foreground">Assigned To</TableHead>
                                    <TableHead className="font-semibold text-muted-foreground">Period</TableHead>
                                    <TableHead className="text-right font-semibold text-muted-foreground">Remaining</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {data.length === 0 && (<TableRow>
                                    <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">No active vehicles found.</TableCell>
                                </TableRow>)}
                                {data.map((item) => (<TableRow key={item.id} className="border-b border-border hover:bg-muted/50 transition-colors">
                                    <TableCell className="font-semibold text-foreground">{item.vehicleCode}</TableCell>
                                    <TableCell className="text-muted-foreground">{item.type}</TableCell>
                                    <TableCell>
                                        <Badge variant={item.status === 'ACTIVE' ? 'default' : 'secondary'} className={item.status === 'ACTIVE' ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 hover:bg-emerald-200 border-0" : "bg-muted text-muted-foreground"}>
                                            {item.status}
                                        </Badge>
                                    </TableCell>
                                    <TableCell>
                                        {item.assignment ? (
                                            item.assignment.isInternal ? (
                                                <span className="font-semibold text-sm text-primary italic">Internal Assignment</span>
                                            ) : (
                                                <div className="flex flex-col">
                                                    <span className="font-medium text-sm text-foreground" title={item.assignment.customerName}>{truncateString(item.assignment.customerName, 20) || "-"}</span>
                                                    <span className="text-xs text-muted-foreground" title={item.assignment.projectName}>{truncateString(item.assignment.projectName, 20) || "-"}</span>
                                                </div>
                                            )
                                        ) : (<span className="text-muted-foreground italic">Unassigned</span>)}
                                    </TableCell>
                                    <TableCell>
                                        {item.assignment ? (<span className="text-sm text-muted-foreground">
                                            {new Date(item.assignment.startDate).toLocaleDateString()} &rarr; {new Date(item.assignment.endDate).toLocaleDateString()}
                                        </span>) : ("-")}
                                    </TableCell>
                                    <TableCell className="text-right">
                                        {item.daysRemaining !== undefined && item.daysRemaining > 0 ? (<Badge variant="outline" className={item.daysRemaining < 5 ? "text-rose-700 border-rose-200 bg-rose-50 dark:bg-rose-500/15 dark:text-rose-400 dark:border-rose-500/25" : "text-muted-foreground border-border"}>
                                            {item.daysRemaining} days
                                        </Badge>) : ("-")}
                                    </TableCell>
                                </TableRow>))}
                            </TableBody>
                        </Table>
                    </div>
                </CardContent>
            </Card>
        </TooltipProvider>
    );
}
