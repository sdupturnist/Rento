"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { ReportHeader } from "@/app/Components/reports/ReportHeader";
import { ReportFilterPanel } from "@/app/Components/reports/ReportFilterPanel";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";
import { Label } from "@/app/Components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { Card, CardContent } from "@/app/Components/ui/card";
import { toast } from "sonner";
import { generateReportPDF, generateReportExcel, formatDataForExport } from "@/app/lib/export-utils";

export default function DetourReportPage() {
    const [dateFrom, setDateFrom] = useState(undefined);
    const [dateTo, setDateTo] = useState(undefined);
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

    const { data: reportData, isLoading: loading } = useQuery({
        queryKey: ["report-detour", dateFrom?.toISOString(), dateTo?.toISOString(), customerId, projectId],
        queryFn: async () => {
            const params = new URLSearchParams();
            if (dateFrom) params.append("dateFrom", dateFrom.toISOString());
            if (dateTo) params.append("dateTo", dateTo.toISOString());
            if (customerId !== "all") params.append("customerId", customerId);
            if (projectId !== "all") params.append("projectId", projectId);
            const res = await fetch(`/api/reports/detour?${params.toString()}`);
            if (!res.ok) throw new Error("Failed to fetch report data");
            return res.json();
        },
    });

    const rows = reportData?.rows || [];

    const clearFilters = () => {
        setDateFrom(undefined);
        setDateTo(undefined);
        setCustomerId("all");
        setProjectId("all");
    };

    const prepareExportData = () => rows.map(r => ({
        _template: r.templateName || "—",
        _customer: r.companyName || "Internal",
        _project: r.projectName || "-",
        _start: r.startDate ? format(new Date(r.startDate), "dd MMM yyyy") : "-",
        _end: r.endDate ? format(new Date(r.endDate), "dd MMM yyyy") : "-",
        _days: String(r.totalDays || 0),
        _hours: Number(r.totalHours || 0).toFixed(2),
        _ot: Number(r.overtimeHours || 0).toFixed(2),
        _vehicles: String(r.vehicleCount || 0),
        _operators: String(r.operatorCount || 0),
        _materials: String(r.materialCount || 0),
        _labour: String(r.labourCount || 0),
        _labourers: String(r.labourerCount || 0),
    }));

    const exportColumns = [
        { key: "_template", header: "Template" },
        { key: "_customer", header: "Customer" },
        { key: "_project", header: "Project" },
        { key: "_start", header: "Start Date" },
        { key: "_end", header: "End Date" },
        { key: "_days", header: "Days" },
        { key: "_hours", header: "Total Hours" },
        { key: "_ot", header: "OT Hours" },
        { key: "_vehicles", header: "Vehicles" },
        { key: "_operators", header: "Operators" },
        { key: "_materials", header: "Materials" },
        { key: "_labour", header: "Labour Types" },
        ...(rows.some((r) => Number(r.labourerCount) > 0) ? [{ key: "_labourers", header: "Labourers" }] : []),
    ];

    const handleExportPDF = async () => {
        try {
            const { headers, rows: exportedRows } = formatDataForExport(prepareExportData(), exportColumns);
            await generateReportPDF("Detour Service Report", headers, exportedRows, `detour-report-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("PDF exported successfully");
        } catch (e) { console.error(e); toast.error("Failed to export PDF"); }
    };

    const handleExportExcel = async () => {
        try {
            const { headers, rows: exportedRows } = formatDataForExport(prepareExportData(), exportColumns);
            generateReportExcel("Detour Service Report", headers, exportedRows, `detour-report-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("Excel exported successfully");
        } catch (e) { console.error(e); toast.error("Failed to export Excel"); }
    };

    return (
        <div className="p-6 space-y-6">
            <ReportHeader
                title="Detour Service Report"
                description="Detour deployments grouped by service template, customer, and period"
                backHref="/reports"
                onExportPDF={handleExportPDF}
                onExportExcel={handleExportExcel}
            />

            <ReportFilterPanel onClear={clearFilters}>
                <div className="space-y-2">
                    <Label>From Date</Label>
                    <FormattedDatePicker value={dateFrom} onChange={setDateFrom} placeholder="Select start date" />
                </div>
                <div className="space-y-2">
                    <Label>To Date</Label>
                    <FormattedDatePicker value={dateTo} onChange={setDateTo} placeholder="Select end date" />
                </div>
                <div className="space-y-2">
                    <Label>Customer</Label>
                    <Select value={customerId} onValueChange={(val) => { setCustomerId(val); setProjectId("all"); }}>
                        <SelectTrigger><SelectValue placeholder="All" /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All</SelectItem>
                            {customers.map((c) => (<SelectItem key={c.id} value={String(c.id)}>{c.companyName}</SelectItem>))}
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-2">
                    <Label>Project</Label>
                    <Select value={projectId} onValueChange={setProjectId}>
                        <SelectTrigger><SelectValue placeholder="All" /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All</SelectItem>
                            {projects.map((p) => (<SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>))}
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
                                    <TableHead className="h-10">Template</TableHead>
                                    <TableHead className="h-10">Customer</TableHead>
                                    <TableHead className="h-10">Project</TableHead>
                                    <TableHead className="h-10">Period</TableHead>
                                    <TableHead className="h-10 text-center">Days</TableHead>
                                    <TableHead className="h-10 text-right">Hours</TableHead>
                                    <TableHead className="h-10 text-right">OT Hrs</TableHead>
                                    <TableHead className="h-10 text-center">Resources</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (
                                    <TableRow><TableCell colSpan={8} className="h-24 text-center">Loading...</TableCell></TableRow>
                                ) : rows.length === 0 ? (
                                    <TableRow><TableCell colSpan={8} className="h-24 text-center">No detour deployments found.</TableCell></TableRow>
                                ) : rows.map((row, idx) => (
                                    <TableRow key={idx} className="hover:bg-muted/40 border-border">
                                        <TableCell className="font-medium">{row.templateName || <span className="text-muted-foreground italic text-xs">No template</span>}</TableCell>
                                        <TableCell>{row.companyName || <span className="text-muted-foreground italic text-xs">Internal</span>}</TableCell>
                                        <TableCell>{row.projectName || "-"}</TableCell>
                                        <TableCell className="text-xs text-muted-foreground">
                                            {row.startDate ? format(new Date(row.startDate), "dd MMM yyyy") : "—"}
                                            {" – "}
                                            {row.endDate ? format(new Date(row.endDate), "dd MMM yyyy") : "—"}
                                        </TableCell>
                                        <TableCell className="text-center">{row.totalDays}</TableCell>
                                        <TableCell className="text-right font-medium">{Number(row.totalHours || 0).toFixed(2)}</TableCell>
                                        <TableCell className="text-right text-amber-600">{Number(row.overtimeHours || 0).toFixed(2)}</TableCell>
                                        <TableCell className="text-center">
                                            <div className="flex justify-center gap-2 text-xs text-muted-foreground">
                                                {row.vehicleCount > 0 && <span>{row.vehicleCount}V</span>}
                                                {row.operatorCount > 0 && <span>{row.operatorCount}Op</span>}
                                                {row.materialCount > 0 && <span>{row.materialCount}Mat</span>}
                                                {row.labourCount > 0 && <span>{row.labourCount}Lab</span>}
                                                {row.labourerCount > 0 && <span>{row.labourerCount}Lbr</span>}
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                    <div className="px-4 py-3 text-sm text-muted-foreground">
                        {rows.length} detour deployment{rows.length !== 1 ? "s" : ""} found
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
