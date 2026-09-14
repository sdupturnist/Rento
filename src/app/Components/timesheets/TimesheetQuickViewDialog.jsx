"use client";
import Link from "next/link";
import { format } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { Loader2, ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/app/Components/ui/dialog";
import { Button } from "@/app/Components/ui/button";
import { Badge } from "@/app/Components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { useSettings } from "@/app/Components/providers/SettingsProvider";

function lineResourceLabel(line) {
    const bt = line.blockType || "VEHICLE";
    if (bt === "VEHICLE") return line.vehicleCode ? `${line.vehicleCode}${line.modelName ? ` — ${line.modelName}` : ""}` : "—";
    if (bt === "OPERATOR") return line.operatorName || "—";
    if (bt === "MATERIAL") return line.materialName || "—";
    if (bt === "LABOUR") return line.labourTypeName || "—";
    if (bt === "DETOUR") return line.detourTemplateName || "Detour Service";
    return "—";
}

/**
 * Read-only quick-look at a Timesheet, opened from anywhere a Timesheet is
 * referenced (e.g. the Invoices list) without navigating away from that page.
 * Fetches the same `/api/timesheets/[id]` the full detail page uses, but only
 * once the dialog is actually open. Mirrors the full detail page's summary +
 * per-line breakdown (minus PDF-export-only settings and edit actions).
 */
export function TimesheetQuickViewDialog({ timesheetId, open, onOpenChange }) {
    const { currencySymbol } = useSettings();
    const { data: timesheet, isLoading, isError } = useQuery({
        select: (ts) => ({
            ...ts,
            // Every line's calculatedAmount is its own independent billable cost (a
            // VEHICLE line's rent, an OPERATOR line's wage, etc.) — unlike hours, summing
            // all of them never double-counts, so no dedup needed here.
            totalAmount: (ts.lines || []).reduce((sum, l) => sum + Number(l.calculatedAmount || 0), 0),
        }),
        queryKey: ["timesheet-quick-view", timesheetId],
        queryFn: async () => {
            const res = await fetch(`/api/timesheets/${timesheetId}`);
            if (!res.ok) throw new Error("Failed to load timesheet");
            return res.json();
        },
        enabled: open && !!timesheetId,
    });

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-2xl lg:max-w-3xl max-h-[90vh] flex flex-col">
                <DialogHeader>
                    <DialogTitle>Timesheet {timesheet?.timesheetCode || ""}</DialogTitle>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto pr-1 space-y-5">
                    {isLoading && (
                        <div className="flex items-center justify-center py-10 text-muted-foreground">
                            <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
                        </div>
                    )}
                    {isError && (
                        <p className="text-sm text-red-600 py-6 text-center">Could not load this timesheet.</p>
                    )}
                    {timesheet && !isLoading && (
                        <>
                            <div className="flex items-center justify-between">
                                <Badge variant="outline">{timesheet.status}</Badge>
                                <span className="text-xs text-muted-foreground">
                                    Generated {timesheet.generatedAt ? format(new Date(timesheet.generatedAt), "dd MMM yyyy") : "-"}
                                </span>
                            </div>

                            <div className="grid grid-cols-2 gap-3 text-sm">
                                <div>
                                    <div className="text-xs text-muted-foreground">Customer</div>
                                    <div className="font-medium">{timesheet.isInternal ? "Internal" : (timesheet.companyName || "-")}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Project</div>
                                    <div className="font-medium">{timesheet.projectName || "-"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Period</div>
                                    <div className="font-medium">
                                        {timesheet.periodStart ? format(new Date(timesheet.periodStart), "dd MMM yyyy") : "-"}
                                        {" – "}
                                        {timesheet.periodEnd ? format(new Date(timesheet.periodEnd), "dd MMM yyyy") : "-"}
                                    </div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Total Amount</div>
                                    <div className="font-medium">
                                        <CurrencySymbol symbol={currencySymbol} /> {Number(timesheet.totalAmount || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                    </div>
                                </div>
                            </div>

                            <div>
                                <div className="text-xs text-muted-foreground mb-1">Hours</div>
                                <div className="flex gap-4 text-sm">
                                    <span>Regular: <span className="font-medium">{Number(timesheet.totalRegularHours || 0).toFixed(1)}</span></span>
                                    <span>OT: <span className="font-medium text-amber-600">{Number(timesheet.totalOvertimeHours || 0).toFixed(1)}</span></span>
                                    <span>Holiday: <span className="font-medium text-red-600">{Number(timesheet.totalHolidayHours || 0).toFixed(1)}</span></span>
                                </div>
                            </div>

                            {timesheet.assignments?.length > 0 && (
                                <div>
                                    <div className="text-xs text-muted-foreground mb-1">Assignments</div>
                                    <div className="flex flex-wrap gap-1.5">
                                        {timesheet.assignments.map((a) => (
                                            <Badge key={a.id} variant="secondary" className="font-mono text-xs">{a.assignmentCode}</Badge>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {timesheet.lines?.length > 0 && (
                                <div>
                                    <div className="text-xs text-muted-foreground mb-1.5">Line Items ({timesheet.lines.length})</div>
                                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto">
                                        <Table>
                                            <TableHeader>
                                                <TableRow>
                                                    <TableHead className="text-xs">Date</TableHead>
                                                    <TableHead className="text-xs">Type</TableHead>
                                                    <TableHead className="text-xs">Resource</TableHead>
                                                    <TableHead className="text-xs text-right">Reg</TableHead>
                                                    <TableHead className="text-xs text-right">OT</TableHead>
                                                    <TableHead className="text-xs text-right">Hol</TableHead>
                                                    <TableHead className="text-xs text-right">Qty</TableHead>
                                                    <TableHead className="text-xs text-right">Amount</TableHead>
                                                </TableRow>
                                            </TableHeader>
                                            <TableBody>
                                                {timesheet.lines.map((line) => {
                                                    const bt = line.blockType || "VEHICLE";
                                                    const isQtyBased = bt === "MATERIAL" || bt === "LABOUR";
                                                    const hasBilledDivergence = bt === "VEHICLE" && line.billedHours != null
                                                        && Math.abs(Number(line.billedHours) - Number(line.totalHours || 0)) > 0.001;
                                                    return (
                                                        <TableRow key={line.id}>
                                                            <TableCell className="text-xs whitespace-nowrap">{format(new Date(line.date), "dd MMM")}</TableCell>
                                                            <TableCell className="text-xs"><Badge variant="secondary" className="text-[10px]">{bt}</Badge></TableCell>
                                                            <TableCell className="text-xs">
                                                                {lineResourceLabel(line)}
                                                                {bt === "VEHICLE" && line.operatorName && (
                                                                    <div className="text-[10px] text-muted-foreground">Op: {line.operatorName}</div>
                                                                )}
                                                            </TableCell>
                                                            <TableCell className="text-xs text-right">{isQtyBased ? "—" : Number(line.regularHours || 0).toFixed(1)}</TableCell>
                                                            <TableCell className="text-xs text-right">{isQtyBased ? "—" : Number(line.overtimeHours || 0).toFixed(1)}</TableCell>
                                                            <TableCell className="text-xs text-right">{isQtyBased ? "—" : Number(line.holidayHours || 0).toFixed(1)}</TableCell>
                                                            <TableCell className="text-xs text-right">{isQtyBased ? Number(line.quantity || 0) : "—"}</TableCell>
                                                            <TableCell className="text-xs text-right">
                                                                <CurrencySymbol symbol={currencySymbol} /> {Number(line.calculatedAmount || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                                                {hasBilledDivergence && (
                                                                    <div className="text-[10px] text-amber-600">billed {Number(line.billedHours).toFixed(1)}h</div>
                                                                )}
                                                            </TableCell>
                                                        </TableRow>
                                                    );
                                                })}
                                            </TableBody>
                                        </Table>
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                </div>

                <DialogFooter>
                    {timesheet && (
                        <Button variant="outline" asChild>
                            <Link href={`/timesheets/${timesheet.id}`} onClick={() => onOpenChange(false)}>
                                <ExternalLink className="h-4 w-4 mr-2" /> View Full Timesheet
                            </Link>
                        </Button>
                    )}
                    <Button onClick={() => onOpenChange(false)}>Close</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
