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
import { User, Hash, Flag, Briefcase, ClipboardList, Clock, Banknote, Building2 } from "lucide-react";

const statusColors = {
    ACTIVE: "default",
    COMPLETED: "secondary",
    CANCELLED: "destructive",
    STOPPED: "destructive",
    DRAFT: "outline",
    ON_LEAVE: "outline",
    DISABLED: "destructive",
    BLOCKED: "destructive",
    INACTIVE: "secondary",
};

const fmtHours = (n) => (n || 0).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const workTypeLabel = (blockTypes) => (blockTypes || []).map((t) => (t === "LABOUR" ? "Labour" : t)).join(", ") || "-";

const typeLabel = (a) => workTypeLabel(a.blockTypes) + (a.isDetour ? " (Detour)" : "");

const formatPeriodLabel = (period) => {
    if (!period?.startDate && !period?.endDate) return "All Time";
    if (period.startDate && period.startDate === period.endDate) {
        return format(new Date(period.startDate), "dd MMM yyyy");
    }
    const from = period.startDate ? format(new Date(period.startDate), "dd MMM yyyy") : "Beginning";
    const to = period.endDate ? format(new Date(period.endDate), "dd MMM yyyy") : "Present";
    return `${from} → ${to}`;
};

function LabourPersonReportInner() {
    const { currencySymbol } = useSettings();
    const [reportType, setReportType] = useState("period");
    const [dateFrom, setDateFrom] = useState(undefined);
    const [dateTo, setDateTo] = useState(undefined);
    const [labourId, setLabourId] = useState("");
    const [projectFilter, setProjectFilter] = useState("all");
    const [assignmentFilter, setAssignmentFilter] = useState("all");

    // A role with Reports:View but no Labours:View gets a 403 object here, never an array.
    const { data: labourOptionsData, error: labourOptionsError } = useQuery({
        queryKey: ["labours-person-options"],
        queryFn: async () => {
            const res = await fetch("/api/labours?mode=PERSON");
            if (res.status === 403) throw new Error("NO_ACCESS");
            const json = await res.json().catch(() => []);
            return Array.isArray(json) ? json : [];
        },
        retry: false,
        staleTime: 30 * 1000,
    });
    const labourOptions = Array.isArray(labourOptionsData) ? labourOptionsData : [];
    const noLabourListAccess = labourOptionsError?.message === "NO_ACCESS";

    const { data: reportData, isLoading, error: reportError } = useQuery({
        queryKey: ["report-labour", labourId, reportType, dateFrom?.toISOString(), dateTo?.toISOString()],
        queryFn: async () => {
            const params = new URLSearchParams({ labourId, reportType });
            if (dateFrom) params.append("dateFrom", dateFrom.toISOString());
            if (dateTo) params.append("dateTo", dateTo.toISOString());
            const res = await fetch(`/api/reports/labour-person?${params.toString()}`);
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                if (res.status === 403) throw new Error("You do not have permission to view this report.");
                if (res.status === 409 || body?.unavailable) throw new Error("Labour reports are available in Labour Person mode only. Switch Labour Mode to Person under Settings → Labour.");
                throw new Error(body?.message || "Failed to fetch labour report");
            }
            return res.json();
        },
        enabled: !!labourId,
    });

    const clearFilters = () => {
        setReportType("period");
        setDateFrom(undefined);
        setDateTo(undefined);
        setLabourId("");
        setProjectFilter("all");
        setAssignmentFilter("all");
    };

    const handleLabourChange = (value) => {
        setLabourId(value);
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

    const { labour, period, summary, assignments = [] } = reportData || {};
    // Derived from the fetched rows' actual shape, not the `reportType` control: react-query
    // keeps the previous query's data on screen while a toggle-triggered refetch is in flight,
    // so relying on `reportType` here would read daily-shaped columns off period-shaped rows
    // (or vice versa) for a moment and crash on `format(new Date(undefined))`.
    const isDaily = assignments.length > 0 ? assignments[0].date !== undefined : reportType === "daily";
    const columnCount = isDaily ? 12 : 13;

    // Project/Assignment filters narrow down the itemized "Assignments Worked" table (and its
    // PDF/Excel export) to a single project and/or assignment the labour worked on. Neither
    // /api/projects nor /api/assignments can be filtered by labourId server-side, so both
    // dropdowns' options are derived from this labour's already-fetched assignment rows
    // instead of a separate API call — that's also naturally scoped to exactly what this
    // labour worked on, rather than every project/assignment in the system.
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

    // The labour-wide `summary` from the API would contradict a filtered "Assignments Worked"
    // table/export (e.g. "Assignments: 1" above a table someone filtered down to one project that
    // actually has 3), so recompute it from filteredAssignments whenever either filter is active.
    // Every field, including daysWorked, is an exact sum/Set-size over rows already carrying
    // correct per-row values (estimatedCost included, since it already has the OT/holiday
    // multipliers applied): in Daily mode daysWorked is a distinct-date count over rows that are
    // already one-row-per-day, and in Period mode the Project filter (the only way to match more
    // than one assignment at once) is unavailable, so Assignment filtering here can only narrow
    // to zero or one assignment — summing a single assignment's own `daysWorked` is exact.
    const isFiltered = projectFilter !== "all" || assignmentFilter !== "all";
    const effectiveSummary = !isFiltered || !summary ? summary : {
        daysWorked: isDaily
            ? new Set(filteredAssignments.map((a) => a.date)).size
            : filteredAssignments.reduce((n, a) => n + a.daysWorked, 0),
        totalAssignments: new Set(filteredAssignments.map((a) => a.assignmentId)).size,
        totalProjects: new Set(filteredAssignments.filter((a) => a.project).map((a) => a.project.id)).size,
        regularHours: filteredAssignments.reduce((n, a) => n + a.regularHours, 0),
        overtimeHours: filteredAssignments.reduce((n, a) => n + a.overtimeHours, 0),
        holidayHours: filteredAssignments.reduce((n, a) => n + a.holidayHours, 0),
        workedHours: filteredAssignments.reduce((n, a) => n + a.workedHours, 0),
        estimatedCost: filteredAssignments.reduce((n, a) => n + a.estimatedCost, 0),
    };

    const handleExportPDF = async () => {
        if (!reportData) return;
        try {
            const sections = buildExportSections({ ...reportData, summary: effectiveSummary, assignments: filteredAssignments }, currencySymbol, isDaily ? "daily" : "period");
            await generateMultiTableReportPDF("Labour Report", sections, `labour-${labour.labourCode}-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("PDF exported successfully");
        } catch {
            toast.error("Failed to export PDF");
        }
    };

    const handleExportExcel = () => {
        if (!reportData) return;
        try {
            const sections = buildExportSections({ ...reportData, summary: effectiveSummary, assignments: filteredAssignments }, currencySymbol, isDaily ? "daily" : "period");
            generateMultiSheetReportExcel("Labour Report", sections, `labour-${labour.labourCode}-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("Excel exported successfully");
        } catch {
            toast.error("Failed to export Excel");
        }
    };

    return (
        <div className="p-6 space-y-6">
            <ReportHeader
                title="Labour Report"
                description="Hours, overtime and holiday breakdown by project and customer for a selected period"
                backHref="/reports"
                onExportPDF={handleExportPDF}
                onExportExcel={handleExportExcel}
            />

            <ReportFilterPanel onClear={clearFilters}>
                <div className="space-y-2">
                    <Label>Report Type</Label>
                    <Select value={reportType} onValueChange={handleReportTypeChange}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="period">Period</SelectItem>
                            <SelectItem value="daily">Daily</SelectItem>
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-2">
                    <Label>From Date</Label>
                    <FormattedDatePicker value={dateFrom} onChange={setDateFrom} placeholder="Select start date" />
                </div>
                <div className="space-y-2">
                    <Label>To Date</Label>
                    <FormattedDatePicker value={dateTo} onChange={setDateTo} placeholder="Select end date" />
                </div>
                <div className="space-y-2">
                    <Label>Labour <span className="text-red-500">*</span></Label>
                    {noLabourListAccess && <p className="text-xs text-muted-foreground">You do not have permission to view the labour list (Labours: View is required to pick a labourer).</p>}
                    <Select value={labourId} onValueChange={handleLabourChange}>
                        <SelectTrigger><SelectValue placeholder="Select Labour" /></SelectTrigger>
                        <SelectContent>
                            {labourOptions.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.labourCode ? `${o.labourCode} - ${o.labourType}` : o.labourType}</SelectItem>)}
                        </SelectContent>
                    </Select>
                </div>
                {isDaily && (
                    <div className="space-y-2">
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
                <div className="space-y-2">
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

            {!labourId && (
                <div className="h-48 flex items-center justify-center text-muted-foreground border-2 border-dashed border-border rounded-xl">
                    <p>Select a period and an labour to view the report</p>
                </div>
            )}

            {labourId && isLoading && (
                <div className="h-48 flex items-center justify-center text-muted-foreground">
                    <p>Loading report...</p>
                </div>
            )}

            {labourId && reportError && !isLoading && (
                <div className="h-48 flex items-center justify-center rounded-xl border-2 border-dashed border-red-200 dark:border-red-500/30">
                    <div className="text-center space-y-1">
                        <p className="text-red-500 font-medium">Failed to load report</p>
                        <p className="text-xs text-muted-foreground">{reportError?.message || "Unknown error"}</p>
                    </div>
                </div>
            )}

            {reportData && (
                <div className="space-y-6">
                    {/* Labour Overview */}
                    <Card className="border-border bg-card shadow-xs rounded-xl">
                        <CardContent className="p-5">
                            <div className="grid grid-cols-2 md:grid-cols-3 gap-5">
                                <div className="space-y-0.5">
                                    <p className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1"><Hash className="h-3 w-3" /> Labour Code</p>
                                    <p className="font-mono font-semibold text-sm">{labour.labourCode}</p>
                                </div>
                                <div className="space-y-0.5">
                                    <p className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1"><User className="h-3 w-3" /> Labour Name</p>
                                    <p className="font-semibold text-sm">{labour.name}</p>
                                </div>
                                <div className="space-y-0.5">
                                    <p className="text-xs text-muted-foreground uppercase tracking-wider">Status</p>
                                    <Badge variant={statusColors[labour.status] || "outline"}>{labour.status}</Badge>
                                </div>
                                {labour.nationality && (
                                    <div className="space-y-0.5">
                                        <p className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1"><Flag className="h-3 w-3" /> Nationality</p>
                                        <p className="font-semibold text-sm">{labour.nationality}</p>
                                    </div>
                                )}
                                
                                <div className="space-y-0.5">
                                    <p className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1"><Banknote className="h-3 w-3" /> Rate</p>
                                    <p className="font-semibold text-sm"><CurrencySymbol symbol={currencySymbol} />{labour.hourlyRate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/hr</p>
                                </div>
                                <div className="space-y-0.5">
                                    <p className="text-xs text-muted-foreground uppercase tracking-wider">Period</p>
                                    <p className="font-semibold text-sm">{formatPeriodLabel(period)}</p>
                                </div>
                            </div>
                        </CardContent>
                    </Card>

                    {/* Summary Totals */}
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                        {[
                            { label: "Days Worked", value: effectiveSummary.daysWorked, icon: ClipboardList, color: "text-blue-600 dark:text-blue-400" },
                            { label: "Assignments", value: effectiveSummary.totalAssignments, icon: Briefcase, color: "text-primary" },
                            { label: "Projects", value: effectiveSummary.totalProjects, icon: Building2, color: "text-violet-600 dark:text-violet-400" },
                            { label: "Regular Hours", value: `${fmtHours(effectiveSummary.regularHours)} h`, icon: Clock, color: "text-cyan-600 dark:text-cyan-400" },
                            { label: "OT / Holiday Hours", value: `${fmtHours(effectiveSummary.overtimeHours)} / ${fmtHours(effectiveSummary.holidayHours)} h`, icon: Clock, color: "text-orange-600 dark:text-orange-400" },
                            { label: "Estimated Cost", value: `${currencySymbol} ${effectiveSummary.estimatedCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, icon: Banknote, color: "text-emerald-600 dark:text-emerald-400" },
                        ].map(({ label, value, icon: Icon, color }) => (
                            <Card key={label} className="border-border bg-card shadow-xs rounded-xl">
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
                    <Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
                        <CardHeader className="pb-3 border-b border-border bg-muted/40">
                            <CardTitle className="text-sm font-semibold flex items-center gap-2">
                                <Briefcase className="h-4 w-4 text-muted-foreground" />
                                Assignments Worked
                                <span className="ml-auto text-xs font-normal text-muted-foreground bg-muted px-2 py-0.5 rounded-full">{filteredAssignments.length}</span>
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="p-0">
                            <Table>
                                <TableHeader className="bg-muted/40">
                                    <TableRow className="hover:bg-transparent border-border">
                                        <TableHead className="h-10">Assignment</TableHead>
                                        <TableHead className="h-10">Project</TableHead>
                                        <TableHead className="h-10">Customer</TableHead>
                                        <TableHead className="h-10">Type</TableHead>
                                        <TableHead className="h-10">Vehicle(s)</TableHead>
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
                                        <TableHead className="h-10 text-right">Reg Hrs</TableHead>
                                        <TableHead className="h-10 text-right">OT Hrs</TableHead>
                                        <TableHead className="h-10 text-right">Holiday Hrs</TableHead>
                                        <TableHead className="h-10 text-right">Est. Cost</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {filteredAssignments.length === 0 ? (
                                        <TableRow><TableCell colSpan={columnCount} className="h-20 text-center text-muted-foreground">
                                            {assignments.length === 0
                                                ? "No work logged for this labour in the selected period."
                                                : "No work matches the selected Project/Assignment filter."}
                                        </TableCell></TableRow>
                                    ) : (
                                        filteredAssignments.map((a) => (
                                            <TableRow key={isDaily ? `${a.assignmentId}-${a.date}` : a.assignmentId} className="hover:bg-muted/40 border-border">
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
                                                <TableCell className="text-xs text-muted-foreground">{a.vehicleCodes.length > 0 ? a.vehicleCodes.join(", ") : "-"}</TableCell>
                                                <TableCell><Badge variant={statusColors[a.status] || "outline"}>{a.status}</Badge></TableCell>
                                                {isDaily ? (
                                                    <TableCell className="text-xs text-muted-foreground">
                                                        <span className="flex items-center gap-1.5">
                                                            {format(new Date(a.date), "dd MMM yyyy")}
                                                            {a.isWeekend && <Badge variant="outline" className="text-[10px] px-1.5 py-0">Weekend</Badge>}
                                                        </span>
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
                                                <TableCell className="text-right text-sm">{fmtHours(a.regularHours)}</TableCell>
                                                <TableCell className="text-right text-sm">
                                                    <span className={a.overtimeHours > 0 ? "text-orange-600 dark:text-orange-400 font-medium" : ""}>{fmtHours(a.overtimeHours)}</span>
                                                </TableCell>
                                                <TableCell className="text-right text-sm">
                                                    <span className={a.holidayHours > 0 ? "text-blue-600 dark:text-blue-400 font-medium" : ""}>{fmtHours(a.holidayHours)}</span>
                                                </TableCell>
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
    const { labour, period, summary, assignments } = reportData;
    const isDaily = reportType === "daily";

    const summaryRows = [
        ["Labour", labour.name],
        ["Labour Code", labour.labourCode],
        ["Status", labour.status],
        ["Nationality", labour.nationality || "-"],
        ["Rate", `${currencySymbol} ${labour.hourlyRate.toFixed(2)}/hr`],
        ["Period", formatPeriodLabel(period)],
        ["Days Worked", String(summary.daysWorked)],
        ["Assignments", String(summary.totalAssignments)],
        ["Projects", String(summary.totalProjects)],
        ["Regular Hours", summary.regularHours.toFixed(1)],
        ["Overtime Hours", summary.overtimeHours.toFixed(1)],
        ["Holiday Hours", summary.holidayHours.toFixed(1)],
        ["Total Worked Hours", summary.workedHours.toFixed(1)],
        ["Estimated Cost", `${currencySymbol} ${summary.estimatedCost.toFixed(2)}`],
    ];

    const assignmentHeaders = [
        "Assignment", "Project", "Customer", "Internal", "Type", "Vehicle(s)", "Status",
        ...(isDaily ? ["Date", "Weekend"] : ["First Date", "Last Date", "Days"]),
        "Shift", "Regular Hrs", "OT Hrs", "Holiday Hrs", "Total Hrs", "Est. Cost",
    ];
    const assignmentRows = (assignments || []).map((a) => [
        a.assignmentCode || "-",
        a.project?.name || "-",
        a.customer?.companyName || "-",
        a.isInternal ? "Yes" : "No",
        typeLabel(a),
        a.vehicleCodes.length > 0 ? a.vehicleCodes.join(", ") : "-",
        a.status,
        ...(isDaily
            ? [format(new Date(a.date), "dd MMM yyyy"), a.isWeekend ? "Yes" : "No"]
            : [format(new Date(a.firstDate), "dd MMM yyyy"), format(new Date(a.lastDate), "dd MMM yyyy"), String(a.daysWorked)]),
        a.shiftLabel,
        a.regularHours.toFixed(1),
        a.overtimeHours.toFixed(1),
        a.holidayHours.toFixed(1),
        a.workedHours.toFixed(1),
        a.estimatedCost.toFixed(2),
    ]);

    return [
        { heading: "Summary", headers: ["Metric", "Value"], rows: summaryRows },
        { heading: "Assignments", headers: assignmentHeaders, rows: assignmentRows },
    ];
}

function NoAccessNotice({ title }) {
    return (
        <div className="p-6 space-y-4">
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            <p className="text-muted-foreground">You do not have permission to view this report, or its settings could not be loaded. Please contact your administrator.</p>
        </div>
    );
}

function PersonModeNotice({ title }) {
    return (
        <div className="p-6 space-y-4">
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            <p className="text-muted-foreground">Available in Labour Person mode. Switch Labour Mode to Person under Settings → Labour to use this report.</p>
        </div>
    );
}

export default function LabourPersonReportPage() {
    const { data: labourSettings, isLoading: settingsLoading } = useQuery({
        queryKey: ["labour-settings-public"],
        queryFn: () => fetch("/api/labours/settings").then((r) => (r.ok ? r.json() : { accessError: r.status })),
        staleTime: 0, refetchOnMount: "always",
    });
    if (settingsLoading) return null;
    if (labourSettings?.accessError) return <NoAccessNotice title="Labour Report" />;
    if (labourSettings?.labourMode !== "PERSON") return <PersonModeNotice title="Labour Report" />;
    return <LabourPersonReportInner />;
}
