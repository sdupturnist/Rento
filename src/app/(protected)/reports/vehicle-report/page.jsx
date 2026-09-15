"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { ReportHeader } from "@/app/Components/reports/ReportHeader";
import { ReportFilterPanel } from "@/app/Components/reports/ReportFilterPanel";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";
import { Label } from "@/app/Components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { Badge } from "@/app/Components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { toast } from "sonner";
import { generateMultiTableReportPDF, generateMultiSheetReportExcel } from "@/app/lib/export-utils";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { useSettings } from "@/app/Components/providers/SettingsProvider";
import { Hash, Truck, IdCard, Briefcase, ClipboardList, Clock, Banknote, Building2 } from "lucide-react";

const statusColors = {
    ACTIVE: "default",
    COMPLETED: "secondary",
    CANCELLED: "destructive",
    STOPPED: "destructive",
    DRAFT: "outline",
    UNDER_MAINTENANCE: "outline",
    EXPIRED_REGISTRATION: "destructive",
    INACTIVE: "secondary",
};

const fmtHours = (n) => (n || 0).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const typeLabel = (a) => (a.isDetour ? "Detour" : "Direct");

const formatPeriodLabel = (period) => {
    if (!period?.startDate && !period?.endDate) return "All Time";
    if (period.startDate && period.startDate === period.endDate) {
        return format(new Date(period.startDate), "dd MMM yyyy");
    }
    const from = period.startDate ? format(new Date(period.startDate), "dd MMM yyyy") : "Beginning";
    const to = period.endDate ? format(new Date(period.endDate), "dd MMM yyyy") : "Present";
    return `${from} → ${to}`;
};

export default function VehicleReportPage() {
    const { currencySymbol } = useSettings();
    const [reportType, setReportType] = useState("period");
    const [dateFrom, setDateFrom] = useState(undefined);
    const [dateTo, setDateTo] = useState(undefined);
    const [vehicleId, setVehicleId] = useState("");
    const [projectFilter, setProjectFilter] = useState("all");
    const [assignmentFilter, setAssignmentFilter] = useState("all");

    const { data: vehicleOptions = [] } = useQuery({
        queryKey: ["vehicles-all"],
        queryFn: async () => {
            const res = await fetch("/api/vehicles");
            const data = await res.json();
            return Array.isArray(data) ? data : [];
        },
        staleTime: 30 * 1000,
    });

    const { data: reportData, isLoading, error: reportError } = useQuery({
        queryKey: ["report-vehicle", vehicleId, reportType, dateFrom?.toISOString(), dateTo?.toISOString()],
        queryFn: async () => {
            const params = new URLSearchParams({ vehicleId, reportType });
            if (dateFrom) params.append("dateFrom", dateFrom.toISOString());
            if (dateTo) params.append("dateTo", dateTo.toISOString());
            const res = await fetch(`/api/reports/vehicle-report?${params.toString()}`);
            if (!res.ok) throw new Error("Failed to fetch vehicle report");
            return res.json();
        },
        enabled: !!vehicleId,
    });

    const clearFilters = () => {
        setReportType("period");
        setDateFrom(undefined);
        setDateTo(undefined);
        setVehicleId("");
        setProjectFilter("all");
        setAssignmentFilter("all");
    };

    const handleVehicleChange = (value) => {
        setVehicleId(value);
        setProjectFilter("all");
        setAssignmentFilter("all");
    };

    const handleProjectFilterChange = (value) => {
        setProjectFilter(value);
        setAssignmentFilter("all");
    };

    // The Project filter is Daily-only (see the isDaily-gated field below): in Period mode it
    // could match several assignments at once, and summing their `daysWorked` can overcount a
    // day two of those assignments both worked. Resetting it on the way back to Period means the
    // control is never left silently applying a filter its own UI no longer shows.
    const handleReportTypeChange = (value) => {
        setReportType(value);
        if (value === "period") setProjectFilter("all");
    };

    const { vehicle, period, summary, assignments = [] } = reportData || {};
    // Derived from the fetched rows' actual shape, not the `reportType` control: react-query
    // keeps the previous query's data on screen while a toggle-triggered refetch is in flight,
    // so relying on `reportType` here would read daily-shaped columns off period-shaped rows
    // (or vice versa) for a moment and crash on `format(new Date(undefined))`.
    const isDaily = assignments.length > 0 ? assignments[0].date !== undefined : reportType === "daily";
    const columnCount = isDaily ? 10 : 11;

    // Project/Assignment filters narrow down the itemized "Assignments Worked" table (and its
    // PDF/Excel export) to a single project and/or assignment this vehicle worked on. Neither
    // /api/projects nor /api/assignments can be filtered by vehicleId server-side, so both
    // dropdowns' options are derived from this vehicle's already-fetched assignment rows instead
    // of a separate API call — that's also naturally scoped to exactly what this vehicle worked
    // on, rather than every project/assignment in the system.
    const projectKey = (a) => (a.project ? String(a.project.id) : "internal");
    const projectOptions = [];
    const seenProjects = new Set();
    for (const a of assignments) {
        const key = projectKey(a);
        if (seenProjects.has(key)) continue;
        seenProjects.add(key);
        projectOptions.push({ value: key, label: a.project ? a.project.name : "Internal (No Project)" });
    }

    const assignmentOptions = [];
    const seenAssignments = new Set();
    for (const a of assignments) {
        if (projectFilter !== "all" && projectKey(a) !== projectFilter) continue;
        if (seenAssignments.has(a.assignmentId)) continue;
        seenAssignments.add(a.assignmentId);
        assignmentOptions.push({ value: String(a.assignmentId), label: a.assignmentCode || `#${a.assignmentId}` });
    }

    const filteredAssignments = assignments.filter((a) => {
        if (projectFilter !== "all" && projectKey(a) !== projectFilter) return false;
        if (assignmentFilter !== "all" && String(a.assignmentId) !== assignmentFilter) return false;
        return true;
    });

    // The vehicle-wide `summary` from the API would contradict a filtered "Assignments Worked"
    // table/export (e.g. "Assignments: 1" above a table someone filtered down to one project that
    // actually has 3), so recompute it from filteredAssignments whenever either filter is active.
    // Every field, including daysWorked, is an exact sum/Set-size over rows already carrying
    // correct per-row values (estimatedCost included, since it already has the billing-cycle rules
    // applied): in Daily mode daysWorked is a distinct-date count over rows that are already
    // one-row-per-day, and in Period mode the Project filter (the only way to match more than one
    // assignment at once) is unavailable, so Assignment filtering here can only narrow to zero or
    // one assignment — summing a single assignment's own `daysWorked` is exact.
    const isFiltered = projectFilter !== "all" || assignmentFilter !== "all";
    const effectiveSummary = !isFiltered || !summary ? summary : {
        daysWorked: isDaily
            ? new Set(filteredAssignments.map((a) => a.date)).size
            : filteredAssignments.reduce((n, a) => n + a.daysWorked, 0),
        totalAssignments: new Set(filteredAssignments.map((a) => a.assignmentId)).size,
        totalProjects: new Set(filteredAssignments.filter((a) => a.project).map((a) => a.project.id)).size,
        workedHours: filteredAssignments.reduce((n, a) => n + a.workedHours, 0),
        estimatedCost: filteredAssignments.reduce((n, a) => n + a.estimatedCost, 0),
    };

    const handleExportPDF = () => {
        if (!reportData) return;
        try {
            const sections = buildExportSections({ ...reportData, summary: effectiveSummary, assignments: filteredAssignments }, currencySymbol, isDaily ? "daily" : "period");
            generateMultiTableReportPDF("Vehicle Report", sections, `vehicle-${vehicle.vehicleCode}-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("PDF exported successfully");
        } catch {
            toast.error("Failed to export PDF");
        }
    };

    const handleExportExcel = () => {
        if (!reportData) return;
        try {
            const sections = buildExportSections({ ...reportData, summary: effectiveSummary, assignments: filteredAssignments }, currencySymbol, isDaily ? "daily" : "period");
            generateMultiSheetReportExcel("Vehicle Report", sections, `vehicle-${vehicle.vehicleCode}-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("Excel exported successfully");
        } catch {
            toast.error("Failed to export Excel");
        }
    };

    return (
        <div className="p-6 space-y-6">
            <ReportHeader
                title="Vehicle Report"
                description="Hours breakdown by project and customer for a selected period"
                backHref="/reports"
                onExportPDF={handleExportPDF}
                onExportExcel={handleExportExcel}
            />

            <ReportFilterPanel onClear={clearFilters}>
                <div>
                    <Label>Report Type</Label>
                    <Select value={reportType} onValueChange={handleReportTypeChange}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="period">Period</SelectItem>
                            <SelectItem value="daily">Daily</SelectItem>
                        </SelectContent>
                    </Select>
                </div>
                <div>
                    <Label>From Date</Label>
                    <FormattedDatePicker value={dateFrom} onChange={setDateFrom} placeholder="Select start date" />
                </div>
                <div>
                    <Label>To Date</Label>
                    <FormattedDatePicker value={dateTo} onChange={setDateTo} placeholder="Select end date" />
                </div>
                <div>
                    <Label>Vehicle <span className="text-red-500">*</span></Label>
                    <Select value={vehicleId} onValueChange={handleVehicleChange}>
                        <SelectTrigger><SelectValue placeholder="Select Vehicle" /></SelectTrigger>
                        <SelectContent>
                            {vehicleOptions.map((v) => <SelectItem key={v.id} value={String(v.id)}>{v.vehicleCode || v.regNo || `Vehicle ${v.id}`}</SelectItem>)}
                        </SelectContent>
                    </Select>
                </div>
                {isDaily && (
                    <div>
                        <Label>Project</Label>
                        <Select value={projectFilter} onValueChange={handleProjectFilterChange} disabled={!reportData}>
                            <SelectTrigger><SelectValue placeholder="All" /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">All</SelectItem>
                                {projectOptions.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    </div>
                )}
                <div>
                    <Label>Assignment</Label>
                    <Select value={assignmentFilter} onValueChange={setAssignmentFilter} disabled={!reportData}>
                        <SelectTrigger><SelectValue placeholder="All" /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All</SelectItem>
                            {assignmentOptions.map((a) => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}
                        </SelectContent>
                    </Select>
                </div>
            </ReportFilterPanel>

            {!vehicleId && (
                <div className="h-48 flex items-center justify-center text-muted-foreground border-2 border-dashed rounded-2xl">
                    <p>Select a period and a vehicle to view the report</p>
                </div>
            )}

            {vehicleId && isLoading && (
                <div className="h-48 flex items-center justify-center text-muted-foreground">
                    <p>Loading report...</p>
                </div>
            )}

            {vehicleId && reportError && !isLoading && (
                <div className="h-48 flex items-center justify-center rounded-2xl border-2 border-dashed border-red-200 dark:border-red-900">
                    <div className="text-center space-y-1">
                        <p className="text-red-500 font-medium">Failed to load report</p>
                        <p className="text-xs text-muted-foreground">{reportError?.message || "Unknown error"}</p>
                    </div>
                </div>
            )}

            {reportData && (
                <div className="space-y-6">
                    {/* Vehicle Overview */}
                    <Card className="border-slate-200/60 dark:border-slate-800/60 bg-white/50 dark:bg-slate-900/50 shadow-sm rounded-2xl">
                        <CardContent className="p-5">
                            <div className="grid grid-cols-2 md:grid-cols-3 gap-5">
                                <div className="space-y-0.5">
                                    <p className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1"><Hash className="h-3 w-3" /> Vehicle Code</p>
                                    <p className="font-mono font-semibold text-sm">{vehicle.vehicleCode}</p>
                                </div>
                                <div className="space-y-0.5">
                                    <p className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1"><Truck className="h-3 w-3" /> Vehicle Type</p>
                                    <p className="font-semibold text-sm">{vehicle.vehicleType || "-"}</p>
                                </div>
                                <div className="space-y-0.5">
                                    <p className="text-xs text-muted-foreground uppercase tracking-wider">Status</p>
                                    <Badge variant={statusColors[vehicle.status] || "outline"}>{vehicle.status}</Badge>
                                </div>
                                {vehicle.regNo && (
                                    <div className="space-y-0.5">
                                        <p className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1"><IdCard className="h-3 w-3" /> Reg No</p>
                                        <p className="font-semibold text-sm">{vehicle.regNo}</p>
                                    </div>
                                )}
                                <div className="space-y-0.5">
                                    <p className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1"><Banknote className="h-3 w-3" /> Rent Rate</p>
                                    <p className="font-semibold text-sm"><CurrencySymbol symbol={currencySymbol} />{vehicle.baseRentAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / {vehicle.baseRentType}</p>
                                </div>
                                <div className="space-y-0.5">
                                    <p className="text-xs text-muted-foreground uppercase tracking-wider">Period</p>
                                    <p className="font-semibold text-sm">{formatPeriodLabel(period)}</p>
                                </div>
                            </div>
                        </CardContent>
                    </Card>

                    {/* Summary Totals */}
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
                        {[
                            { label: "Days Worked", value: effectiveSummary.daysWorked, icon: ClipboardList, color: "text-blue-600 dark:text-blue-400" },
                            { label: "Assignments", value: effectiveSummary.totalAssignments, icon: Briefcase, color: "text-indigo-600 dark:text-indigo-400" },
                            { label: "Projects", value: effectiveSummary.totalProjects, icon: Building2, color: "text-violet-600 dark:text-violet-400" },
                            { label: "Worked Hours", value: `${fmtHours(effectiveSummary.workedHours)} h`, icon: Clock, color: "text-cyan-600 dark:text-cyan-400" },
                            { label: "Estimated Cost", value: `${currencySymbol} ${effectiveSummary.estimatedCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, icon: Banknote, color: "text-emerald-600 dark:text-emerald-400" },
                        ].map(({ label, value, icon: Icon, color }) => (
                            <Card key={label} className="border-slate-200/60 dark:border-slate-800/60 bg-white/50 dark:bg-slate-900/50 shadow-sm rounded-2xl">
                                <CardContent className="p-4 flex items-center gap-3">
                                    <div className={`p-2 rounded-lg bg-muted/50 ${color}`}>
                                        <Icon className="h-5 w-5" />
                                    </div>
                                    <div>
                                        <p className="text-xs text-muted-foreground">{label}</p>
                                        <p className={`font-bold text-sm ${color}`}>{value}</p>
                                    </div>
                                </CardContent>
                            </Card>
                        ))}
                    </div>

                    {/* Assignment Breakdown */}
                    <Card className="border-slate-200/60 dark:border-slate-800/60 bg-white/50 dark:bg-slate-900/50 shadow-sm rounded-2xl overflow-hidden">
                        <CardHeader className="pb-3 border-b border-slate-200/60 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-900/50">
                            <CardTitle className="text-sm font-semibold flex items-center gap-2">
                                <Briefcase className="h-4 w-4 text-muted-foreground" />
                                Assignments Worked
                                <span className="ml-auto text-xs font-normal text-muted-foreground bg-muted px-2 py-0.5 rounded-full">{filteredAssignments.length}</span>
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="p-0">
                            <Table>
                                <TableHeader className="bg-slate-50/50 dark:bg-slate-900/50">
                                    <TableRow className="hover:bg-transparent border-slate-200/60 dark:border-slate-800/60">
                                        <TableHead className="h-10">Assignment</TableHead>
                                        <TableHead className="h-10">Project</TableHead>
                                        <TableHead className="h-10">Customer</TableHead>
                                        <TableHead className="h-10">Type</TableHead>
                                        <TableHead className="h-10">Operator(s)</TableHead>
                                        <TableHead className="h-10">Status</TableHead>
                                        {isDaily ? (
                                            <TableHead className="h-10">Date</TableHead>
                                        ) : (
                                            <>
                                                <TableHead className="h-10">Period</TableHead>
                                                <TableHead className="h-10 text-right">Days</TableHead>
                                            </>
                                        )}
                                        <TableHead className="h-10">Shift</TableHead>
                                        <TableHead className="h-10 text-right">Hours</TableHead>
                                        <TableHead className="h-10 text-right">Est. Cost</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {filteredAssignments.length === 0 ? (
                                        <TableRow><TableCell colSpan={columnCount} className="h-20 text-center text-muted-foreground">
                                            {assignments.length === 0
                                                ? "No work logged for this vehicle in the selected period."
                                                : "No work matches the selected Project/Assignment filter."}
                                        </TableCell></TableRow>
                                    ) : (
                                        filteredAssignments.map((a) => (
                                            <TableRow key={isDaily ? `${a.assignmentId}-${a.date}` : a.assignmentId} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/50 border-slate-200/60 dark:border-slate-800/60">
                                                <TableCell>
                                                    <span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">{a.assignmentCode || "-"}</span>
                                                </TableCell>
                                                <TableCell className="text-sm">
                                                    {a.project ? (
                                                        <span className="flex items-center gap-1">{a.project.name}</span>
                                                    ) : (
                                                        <Badge variant="outline" className="text-[10px] px-1.5 py-0">Internal</Badge>
                                                    )}
                                                </TableCell>
                                                <TableCell className="text-sm text-muted-foreground">{a.customer?.companyName || "-"}</TableCell>
                                                <TableCell className="text-xs text-muted-foreground">{typeLabel(a)}</TableCell>
                                                <TableCell className="text-xs text-muted-foreground">{a.operatorNames.length > 0 ? a.operatorNames.join(", ") : "-"}</TableCell>
                                                <TableCell><Badge variant={statusColors[a.status] || "outline"}>{a.status}</Badge></TableCell>
                                                {isDaily ? (
                                                    <TableCell className="text-xs text-muted-foreground">
                                                        {format(new Date(a.date), "dd MMM yyyy")}
                                                    </TableCell>
                                                ) : (
                                                    <>
                                                        <TableCell className="text-xs text-muted-foreground">
                                                            {format(new Date(a.firstDate), "dd MMM")} → {format(new Date(a.lastDate), "dd MMM yyyy")}
                                                        </TableCell>
                                                        <TableCell className="text-right text-sm">{a.daysWorked}</TableCell>
                                                    </>
                                                )}
                                                <TableCell className="text-xs text-muted-foreground">
                                                    <span className={a.hasTimedShift ? "text-purple-600 dark:text-purple-400 font-medium" : ""}>{a.shiftLabel}</span>
                                                </TableCell>
                                                <TableCell className="text-right text-sm">{fmtHours(a.workedHours)}</TableCell>
                                                <TableCell className="text-right text-sm font-medium">
                                                    <CurrencySymbol symbol={currencySymbol} />{a.estimatedCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </TableCell>
                                            </TableRow>
                                        ))
                                    )}
                                </TableBody>
                            </Table>
                        </CardContent>
                    </Card>
                </div>
            )}
        </div>
    );
}

function buildExportSections(reportData, currencySymbol, reportType) {
    const { vehicle, period, summary, assignments } = reportData;
    const isDaily = reportType === "daily";

    const summaryRows = [
        ["Vehicle Code", vehicle.vehicleCode],
        ["Vehicle Type", vehicle.vehicleType || "-"],
        ["Status", vehicle.status],
        ["Reg No", vehicle.regNo || "-"],
        ["Rent Rate", `${currencySymbol} ${vehicle.baseRentAmount.toFixed(2)} / ${vehicle.baseRentType}`],
        ["Period", formatPeriodLabel(period)],
        ["Days Worked", String(summary.daysWorked)],
        ["Assignments", String(summary.totalAssignments)],
        ["Projects", String(summary.totalProjects)],
        ["Total Worked Hours", summary.workedHours.toFixed(1)],
        ["Estimated Cost", `${currencySymbol} ${summary.estimatedCost.toFixed(2)}`],
    ];

    const assignmentHeaders = [
        "Assignment", "Project", "Customer", "Internal", "Type", "Operator(s)", "Status",
        ...(isDaily ? ["Date"] : ["First Date", "Last Date", "Days"]),
        "Shift", "Hours", "Est. Cost",
    ];
    const assignmentRows = (assignments || []).map((a) => [
        a.assignmentCode || "-",
        a.project?.name || "-",
        a.customer?.companyName || "-",
        a.isInternal ? "Yes" : "No",
        typeLabel(a),
        a.operatorNames.length > 0 ? a.operatorNames.join(", ") : "-",
        a.status,
        ...(isDaily
            ? [format(new Date(a.date), "dd MMM yyyy")]
            : [format(new Date(a.firstDate), "dd MMM yyyy"), format(new Date(a.lastDate), "dd MMM yyyy"), String(a.daysWorked)]),
        a.shiftLabel,
        a.workedHours.toFixed(1),
        a.estimatedCost.toFixed(2),
    ]);

    return [
        { heading: "Summary", headers: ["Metric", "Value"], rows: summaryRows },
        { heading: "Assignments", headers: assignmentHeaders, rows: assignmentRows },
    ];
}
