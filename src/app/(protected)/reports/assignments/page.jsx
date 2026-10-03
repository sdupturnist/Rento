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
import { StatusBadge } from "@/app/Components/common/StatusBadge";
import { Card, CardContent } from "@/app/Components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { toast } from "sonner";
import { generateReportPDF, generateReportExcel, formatDataForExport } from "@/app/lib/export-utils";
import { fetchAllReportRows } from "@/app/lib/report-export-fetch";
export default function AssignmentsReportPage() {
    const [page, setPage] = useState(1);
    const perPage = 50;
    const [dateFrom, setDateFrom] = useState(undefined);
    const [dateTo, setDateTo] = useState(undefined);
    const [status, setStatus] = useState("all");
    const [customerId, setCustomerId] = useState("all");
    const [projectId, setProjectId] = useState("all");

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
        if (dateFrom) params.append("dateFrom", dateFrom.toISOString());
        if (dateTo) params.append("dateTo", dateTo.toISOString());
        if (status && status !== "all") params.append("status", status);
        if (customerId !== "all") params.append("customerId", customerId);
        if (projectId !== "all") params.append("projectId", projectId);
        return params;
    };
    // All rows for the current filters (not just the visible page), bounded at 10,000.
    const fetchExportRows = async () => {
        const { rows, truncated } = await fetchAllReportRows((pg, pp) => `/api/reports/assignments?${buildReportParams(pg, pp).toString()}`, "assignments");
        if (truncated) toast.warning("Export limited to the first 10,000 rows. Narrow the filters to export the rest.");
        return rows;
    };

    const { data: reportData, isLoading: loading } = useQuery({
        queryKey: ["report-assignments", page, dateFrom?.toISOString(), dateTo?.toISOString(), status, customerId, projectId],
        queryFn: async () => {
            const res = await fetch(`/api/reports/assignments?${buildReportParams(page, perPage).toString()}`);
            if (!res.ok) throw new Error("Failed to fetch report data");
            return res.json();
        },
    });

    const assignments = reportData?.assignments || [];
    const total = reportData?.total || 0;

    const clearFilters = () => {
        setDateFrom(undefined);
        setDateTo(undefined);
        setStatus("all");
        setCustomerId("all");
        setProjectId("all");
        setPage(1);
    };
    // Labourer column only appears once some assignment actually books person-mode labour.
    const showLabourers = assignments.some((a) => Number(a.totalLabourers) > 0);
    const handleExportPDF = async () => {
        try {
            const { headers, rows } = formatDataForExport(await fetchExportRows(), [
                { key: "assignmentCode", header: "Assignment ID", format: (v) => v || "-" },
                { key: "customer", header: "Customer", format: (v) => v?.companyName || "-" },
                { key: "project", header: "Project", format: (v) => v?.name || "-" },
                { key: "startDate", header: "Start Date", format: (v) => format(new Date(v), "dd MMM yyyy") },
                { key: "endDate", header: "End Date", format: (v) => format(new Date(v), "dd MMM yyyy") },
                { key: "totalVehicles", header: "Vehicles" },
                { key: "totalOperators", header: "Operators" },
                ...(showLabourers ? [{ key: "totalLabourers", header: "Labourers" }] : []),
                { key: "status", header: "Status" },
            ]);
            await generateReportPDF("Assignment Report", headers, rows, `assignments-${format(new Date(), "yyyy-MM-dd")}`);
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
                { key: "assignmentCode", header: "Assignment ID", format: (v) => v || "-" },
                { key: "customer", header: "Customer", format: (v) => v?.companyName || "-" },
                { key: "project", header: "Project", format: (v) => v?.name || "-" },
                { key: "startDate", header: "Start Date", format: (v) => format(new Date(v), "dd MMM yyyy") },
                { key: "endDate", header: "End Date", format: (v) => format(new Date(v), "dd MMM yyyy") },
                { key: "totalVehicles", header: "Vehicles" },
                { key: "totalOperators", header: "Operators" },
                ...(showLabourers ? [{ key: "totalLabourers", header: "Labourers" }] : []),
                { key: "status", header: "Status" },
            ]);
            generateReportExcel("Assignment Report", headers, rows, `assignments-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("Excel exported successfully");
        }
        catch (error) {
            console.error(error);
            toast.error("Failed to export Excel");
        }
    };
    return (<div className="p-6 space-y-6">
            <ReportHeader title="Assignment Report" description="Overview of all assignments with vehicle, operator and labourer counts" backHref="/reports" onExportPDF={handleExportPDF} onExportExcel={handleExportExcel}/>

            <ReportFilterPanel onClear={clearFilters}>
                <div className="space-y-2">
                    <Label>From Date</Label>
                    <FormattedDatePicker value={dateFrom} onChange={setDateFrom} placeholder="Select start date"/>
                </div>
                <div className="space-y-2">
                    <Label>To Date</Label>
                    <FormattedDatePicker value={dateTo} onChange={setDateTo} placeholder="Select end date"/>
                </div>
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
                    <Select value={status} onValueChange={setStatus}>
                        <SelectTrigger>
                            <SelectValue placeholder="All"/>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All</SelectItem>
                            <SelectItem value="ACTIVE">Active</SelectItem>
                            <SelectItem value="COMPLETED">Completed</SelectItem>
                        </SelectContent>
                    </Select>
                </div>
            </ReportFilterPanel>

            <Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
                <CardContent className="p-0">
                    <div className="rounded-xl border border-border overflow-hidden">
                        <Table>
                            <TableHeader className="bg-muted/40">
                                <TableRow className="hover:bg-transparent border-border">
                                    <TableHead className="h-10">Assignment ID</TableHead>
                                    <TableHead className="h-10">Customer</TableHead>
                                    <TableHead className="h-10">Project</TableHead>
                                    <TableHead className="h-10">Start Date</TableHead>
                                    <TableHead className="h-10">End Date</TableHead>
                                    <TableHead className="h-10 text-center">Vehicles</TableHead>
                                    <TableHead className="h-10 text-center">Operators</TableHead>
                                    {showLabourers && <TableHead className="h-10 text-center">Labourers</TableHead>}
                                    <TableHead className="h-10 text-center">Status</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (<TableRow>
                                        <TableCell colSpan={showLabourers ? 9 : 8} className="h-24 text-center">Loading...</TableCell>
                                    </TableRow>) : assignments.length === 0 ? (<TableRow>
                                        <TableCell colSpan={showLabourers ? 9 : 8} className="h-24 text-center">No assignments found.</TableCell>
                                    </TableRow>) : (assignments.map((assignment) => (<TableRow key={assignment.id} className="hover:bg-muted/40 border-border">
                                            <TableCell>
                                                <span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">
                                                    {assignment.assignmentCode || "-"}
                                                </span>
                                            </TableCell>
                                            <TableCell className="max-w-[200px] truncate">{assignment.customer?.companyName || "—"}</TableCell>
                                            <TableCell className="max-w-[200px] truncate">{assignment.project?.name || "-"}</TableCell>
                                            <TableCell>{format(new Date(assignment.startDate), "dd MMM yyyy")}</TableCell>
                                            <TableCell>{format(new Date(assignment.endDate), "dd MMM yyyy")}</TableCell>
                                            <TableCell className="text-center font-medium">{assignment.totalVehicles}</TableCell>
                                            <TableCell className="text-center font-medium">{assignment.totalOperators}</TableCell>
                                            {showLabourers && <TableCell className="text-center font-medium">{assignment.totalLabourers}</TableCell>}
                                            <TableCell className="text-center">
                                                <StatusBadge status={assignment.status} />
                                            </TableCell>
                                        </TableRow>)))}
                            </TableBody>
                        </Table>
                    </div>

                    <div className="mt-4 px-4 pb-4 flex items-center justify-between text-sm text-muted-foreground">
                        <div>Showing {assignments.length} of {total} entries</div>
                        <div className="flex gap-2">
                            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
                                Previous
                            </Button>
                            <Button variant="outline" size="sm" disabled={page * perPage >= total} onClick={() => setPage((p) => p + 1)}>
                                Next
                            </Button>
                        </div>
                    </div>
                </CardContent>
            </Card>
        </div>);
}
