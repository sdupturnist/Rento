"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { ReportHeader } from "@/app/Components/reports/ReportHeader";
import { ReportFilterPanel } from "@/app/Components/reports/ReportFilterPanel";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";
import { Label } from "@/app/Components/ui/label";
import { Button } from "@/app/Components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { Badge } from "@/app/Components/ui/badge";
import { Card, CardContent } from "@/app/Components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { toast } from "sonner";
import { generateReportPDF, generateReportExcel, formatDataForExport } from "@/app/lib/export-utils";
import { fetchAllReportRows } from "@/app/lib/report-export-fetch";

const REPORT_STATUS_LABEL = { DRAFT: "Draft", EXPORTED: "Exported", APPROVED: "Approved", INVOICED: "Invoiced" };

const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 6 }, (_, i) => String(CURRENT_YEAR - i));
const MONTHS = [
    { value: "1", label: "January" }, { value: "2", label: "February" }, { value: "3", label: "March" },
    { value: "4", label: "April" }, { value: "5", label: "May" }, { value: "6", label: "June" },
    { value: "7", label: "July" }, { value: "8", label: "August" }, { value: "9", label: "September" },
    { value: "10", label: "October" }, { value: "11", label: "November" }, { value: "12", label: "December" },
];

function getReportStatus(ts) {
    if (ts.status === "INVOICED") return "INVOICED";
    if (ts.approvedAt) return "APPROVED";
    if (ts.status === "EXPORTED") return "EXPORTED";
    return "DRAFT";
}

export default function TimesheetsReportPage() {
    const [page, setPage] = useState(1);
    const perPage = 50;
    const [status, setStatus] = useState("all");
    const [customerId, setCustomerId] = useState("all");
    const [projectId, setProjectId] = useState("all");
    const [month, setMonth] = useState("all");
    const [year, setYear] = useState("all");
    const [dateFrom, setDateFrom] = useState(undefined);
    const [dateTo, setDateTo] = useState(undefined);

    const handleMonthChange = (val) => {
        setMonth(val);
        if (val !== "all" && year === "all") setYear(String(CURRENT_YEAR));
        setPage(1);
    };

    const { data: customers = [] } = useQuery({
        queryKey: ["clients"],
        queryFn: async () => {
            const res = await fetch("/api/clients");
            const data = await res.json();
            return Array.isArray(data) ? data : [];
        },
    });

    const { data: projects = [] } = useQuery({
        queryKey: ["projects", customerId],
        queryFn: async () => {
            const url = customerId !== "all" ? `/api/projects?customerId=${customerId}` : "/api/projects";
            const res = await fetch(url);
            const data = await res.json();
            return Array.isArray(data) ? data : [];
        },
    });

    // Same filters for the on-screen page and for the export (which walks every page).
    const buildReportParams = (pg, pp) => {
        const params = new URLSearchParams();
        params.append("page", pg.toString());
        params.append("perPage", pp.toString());
        if (status && status !== "all") params.append("status", status);
        if (customerId !== "all") params.append("customerId", customerId);
        if (projectId !== "all") params.append("projectId", projectId);
        if (year !== "all") params.append("year", year);
        if (month !== "all") params.append("month", month);
        // Local calendar day (format), not toISOString(): that shifts the day back in UTC+ zones.
        if (dateFrom) params.append("dateFrom", format(dateFrom, "yyyy-MM-dd"));
        if (dateTo) params.append("dateTo", format(dateTo, "yyyy-MM-dd"));
        return params;
    };
    // All rows for the current filters (not just the visible page), bounded at 10,000.
    const fetchExportRows = async () => {
        const { rows, truncated } = await fetchAllReportRows((pg, pp) => `/api/reports/timesheets?${buildReportParams(pg, pp).toString()}`, "timesheets");
        if (truncated) toast.warning("Export limited to the first 10,000 rows. Narrow the filters to export the rest.");
        return rows.map((ts) => ({ ...ts, reportStatus: getReportStatus(ts) }));
    };

    const { data: reportData, isLoading: loading } = useQuery({
        queryKey: ["report-timesheets", page, status, customerId, projectId, month, year, dateFrom ? format(dateFrom, "yyyy-MM-dd") : null, dateTo ? format(dateTo, "yyyy-MM-dd") : null],
        queryFn: async () => {
            const res = await fetch(`/api/reports/timesheets?${buildReportParams(page, perPage).toString()}`);
            if (!res.ok) throw new Error("Failed to fetch report data");
            return res.json();
        },
    });

    const timesheets = (reportData?.timesheets || []).map((ts) => ({ ...ts, reportStatus: getReportStatus(ts) }));
    const total = reportData?.total || 0;

    const clearFilters = () => {
        setStatus("all");
        setCustomerId("all");
        setProjectId("all");
        setMonth("all");
        setYear("all");
        setDateFrom(undefined);
        setDateTo(undefined);
        setPage(1);
    };
    // Labourer column only appears once a timesheet actually bills person-mode labour.
    const showLabourers = timesheets.some((ts) => Number(ts.totalLabourers) > 0);
    const handleExportPDF = async () => {
        try {
            const { headers, rows } = formatDataForExport(await fetchExportRows(), [
                { key: "id", header: "ID", format: (v) => `#${v}` },
                { key: "customer", header: "Customer", format: (v) => v.companyName },
                { key: "project", header: "Project", format: (v) => v?.name || "-" },
                { key: "totalVehicles", header: "Vehicles" },
                { key: "totalOperators", header: "Operators" },
                ...(showLabourers ? [{ key: "totalLabourers", header: "Labourers" }] : []),
                { key: "totalWorkedHours", header: "Total Hours", format: (v) => v.toFixed(2) },
                { key: "reportStatus", header: "Status", format: (v) => REPORT_STATUS_LABEL[v] },
                { key: "createdAt", header: "Created", format: (v) => format(new Date(v), "dd MMM yyyy") },
            ]);
            await generateReportPDF("Timesheet Report", headers, rows, `timesheets-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("PDF exported successfully");
        }
        catch (error) {
            console.error(error);
            toast.error("Failed to export PDF");
        }
    };
    const handleExportExcel = async () => {
        try {
            const { headers, rows } = formatDataForExport(await fetchExportRows(), [
                { key: "id", header: "ID", format: (v) => `#${v}` },
                { key: "customer", header: "Customer", format: (v) => v.companyName },
                { key: "project", header: "Project", format: (v) => v?.name || "-" },
                { key: "totalVehicles", header: "Vehicles" },
                { key: "totalOperators", header: "Operators" },
                ...(showLabourers ? [{ key: "totalLabourers", header: "Labourers" }] : []),
                { key: "totalWorkedHours", header: "Total Hours", format: (v) => v.toFixed(2) },
                { key: "reportStatus", header: "Status", format: (v) => REPORT_STATUS_LABEL[v] },
                { key: "createdAt", header: "Created", format: (v) => format(new Date(v), "dd MMM yyyy") },
            ]);
            generateReportExcel("Timesheet Report", headers, rows, `timesheets-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("Excel exported successfully");
        }
        catch (error) {
            console.error(error);
            toast.error("Failed to export Excel");
        }
    };
    return (<div className="p-6 space-y-6">
            <ReportHeader title="Timesheet Report" description="Overview of all timesheets with summary metrics" backHref="/reports" onExportPDF={handleExportPDF} onExportExcel={handleExportExcel}/>

            <ReportFilterPanel onClear={clearFilters}>
                <div className="space-y-2">
                    <Label>Customer</Label>
                    <Select value={customerId} onValueChange={(val) => { setCustomerId(val); setProjectId("all"); }}>
                        <SelectTrigger>
                            <SelectValue placeholder="All"/>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All</SelectItem>
                            {customers.map((c) => (<SelectItem key={c.id} value={String(c.id)}>{c.companyName}</SelectItem>))}
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-2">
                    <Label>Project</Label>
                    <Select value={projectId} onValueChange={setProjectId}>
                        <SelectTrigger>
                            <SelectValue placeholder="All"/>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All</SelectItem>
                            {projects.map((p) => (<SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>))}
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-2">
                    <Label>Status</Label>
                    <Select value={status} onValueChange={(val) => { setStatus(val); setPage(1); }}>
                        <SelectTrigger>
                            <SelectValue placeholder="All"/>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All</SelectItem>
                            <SelectItem value="DRAFT">Draft</SelectItem>
                            <SelectItem value="EXPORTED">Exported</SelectItem>
                            <SelectItem value="APPROVED">Approved</SelectItem>
                            <SelectItem value="INVOICED">Invoiced</SelectItem>
                            <SelectItem value="NON_INVOICED">Non-Invoiced</SelectItem>
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-2">
                    <Label>Month</Label>
                    <Select value={month} onValueChange={handleMonthChange}>
                        <SelectTrigger>
                            <SelectValue placeholder="All"/>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All</SelectItem>
                            {MONTHS.map((m) => (<SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>))}
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-2">
                    <Label>Year</Label>
                    <Select value={year} onValueChange={(val) => { setYear(val); if (val === "all") setMonth("all"); setPage(1); }}>
                        <SelectTrigger>
                            <SelectValue placeholder="All"/>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All</SelectItem>
                            {YEARS.map((y) => (<SelectItem key={y} value={y}>{y}</SelectItem>))}
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-2">
                    <Label>From Date</Label>
                    <FormattedDatePicker value={dateFrom} onChange={(d) => { setDateFrom(d); setPage(1); }} placeholder="Select start date"/>
                </div>
                <div className="space-y-2">
                    <Label>To Date</Label>
                    <FormattedDatePicker value={dateTo} onChange={(d) => { setDateTo(d); setPage(1); }} placeholder="Select end date"/>
                </div>
            </ReportFilterPanel>

            <Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
                <CardContent className="p-0">
                    <div className="rounded-xl border border-border overflow-hidden">
                        <Table>
                            <TableHeader className="bg-muted/40">
                                <TableRow className="hover:bg-transparent border-border">
                                    <TableHead className="h-10">ID</TableHead>
                                    <TableHead className="h-10">Customer</TableHead>
                                    <TableHead className="h-10">Project</TableHead>
                                    <TableHead className="h-10 text-center">Vehicles</TableHead>
                                    <TableHead className="h-10 text-center">Operators</TableHead>
                                    {showLabourers && <TableHead className="h-10 text-center">Labourers</TableHead>}
                                    <TableHead className="h-10 text-center">{month !== "all" || year !== "all" || dateFrom || dateTo ? "Hours in Period" : "Total Hours"}</TableHead>
                                    <TableHead className="h-10 text-center">Status</TableHead>
                                    <TableHead className="h-10">Created</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (<TableRow>
                                        <TableCell colSpan={showLabourers ? 9 : 8} className="h-24 text-center">Loading...</TableCell>
                                    </TableRow>) : timesheets.length === 0 ? (<TableRow>
                                        <TableCell colSpan={showLabourers ? 9 : 8} className="h-24 text-center">No timesheets found.</TableCell>
                                    </TableRow>) : (timesheets.map((ts) => (<TableRow key={ts.id} className="hover:bg-muted/40 border-border">
                                            <TableCell>#{ts.id}</TableCell>
                                            <TableCell className="max-w-[200px] truncate">{ts.customer?.companyName || "—"}</TableCell>
                                            <TableCell className="max-w-[200px] truncate">{ts.project?.name || "-"}</TableCell>
                                            <TableCell className="text-center font-medium">{ts.totalVehicles}</TableCell>
                                            <TableCell className="text-center font-medium">{ts.totalOperators}</TableCell>
                                            {showLabourers && <TableCell className="text-center font-medium">{ts.totalLabourers}</TableCell>}
                                            <TableCell className="text-center font-medium">{ts.totalWorkedHours.toFixed(2)}</TableCell>
                                            <TableCell className="text-center">
                                                {ts.reportStatus === "INVOICED" ? (
                                                    <Badge variant="default" className="bg-green-600">Invoiced</Badge>
                                                ) : ts.reportStatus === "APPROVED" ? (
                                                    <Badge variant="outline" className="bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 border-emerald-200 dark:border-emerald-500/30 font-medium">Approved</Badge>
                                                ) : ts.reportStatus === "EXPORTED" ? (
                                                    <Badge variant="default" className="bg-blue-600">Exported</Badge>
                                                ) : (
                                                    <Badge variant="secondary">Draft</Badge>
                                                )}
                                            </TableCell>
                                            <TableCell>{format(new Date(ts.createdAt), "dd MMM yyyy")}</TableCell>
                                        </TableRow>)))}
                            </TableBody>
                        </Table>
                    </div>

                    <div className="mt-4 px-4 pb-4 flex items-center justify-between text-sm text-muted-foreground">
                        <div>Showing {timesheets.length} of {total} entries</div>
                        <div className="flex gap-2">
                            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                            <Button variant="outline" size="sm" disabled={timesheets.length < perPage} onClick={() => setPage((p) => p + 1)}>Next</Button>
                        </div>
                    </div>
                </CardContent>
            </Card>
        </div>);
}
