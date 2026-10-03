"use client";
import { useState, useEffect } from "react";
import { ReportHeader } from "@/app/Components/reports/ReportHeader";
import { ReportFilterPanel } from "@/app/Components/reports/ReportFilterPanel";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";
import { Label } from "@/app/Components/ui/label";
import { Button } from "@/app/Components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { Card, CardContent } from "@/app/Components/ui/card";
import { toast } from "sonner";
import { generateReportPDF, generateReportExcel, formatDataForExport } from "@/app/lib/export-utils";
import { fetchAllReportRows } from "@/app/lib/report-export-fetch";
import { format } from "date-fns";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { useQuery } from "@tanstack/react-query";

function LabourUtilizationInner() {
    const [page, setPage] = useState(1);
    const perPage = 50;
    const [dateFrom, setDateFrom] = useState(undefined);
    const [dateTo, setDateTo] = useState(undefined);
    const [labourId, setLabourId] = useState("all");

    // Query for labourer options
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

    // Query for utilization report data
    // Same filters for the on-screen page and for the export (which walks every page).
    const buildReportParams = (pg, pp) => {
        const params = new URLSearchParams();
        params.append("page", pg.toString());
        params.append("perPage", pp.toString());
        if (dateFrom) params.append("dateFrom", dateFrom.toISOString());
        if (dateTo) params.append("dateTo", dateTo.toISOString());
        if (labourId !== "all") params.append("labourId", labourId);
        return params;
    };
    // All rows for the current filters (not just the visible page), bounded at 10,000.
    const fetchExportRows = async () => {
        const { rows, truncated } = await fetchAllReportRows((pg, pp) => `/api/reports/labour-utilization?${buildReportParams(pg, pp).toString()}`, "labourers");
        if (truncated) toast.warning("Export limited to the first 10,000 rows. Narrow the filters to export the rest.");
        return rows;
    };

    const { data, isLoading: loading, error: reportError } = useQuery({
        queryKey: ["report", "labour-utilization", page, dateFrom, dateTo, labourId],
        queryFn: async () => {
            const res = await fetch(`/api/reports/labour-utilization?${buildReportParams(page, perPage).toString()}`);
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                if (res.status === 403) throw new Error("You do not have permission to view this report.");
                if (res.status === 409 || body?.unavailable) throw new Error("Labour Utilization is available in Labour Person mode only. Switch Labour Mode to Person under Settings → Labour.");
                throw new Error(body?.message || "Failed to fetch report data");
            }
            return res.json();
        },
        staleTime: 60 * 1000,
    });

    const labourers = Array.isArray(data?.labourers) ? data.labourers : [];
    const total = data?.total || 0;

    const clearFilters = () => {
        setDateFrom(undefined);
        setDateTo(undefined);
        setLabourId("all");
        setPage(1);
    };
    const handleExportPDF = async () => {
        try {
            const { headers, rows } = formatDataForExport(await fetchExportRows(), [
                { key: "labourName", header: "Labour" },
                { key: "assignedDays", header: "Assigned Days" },
                { key: "utilizationPercent", header: "Utilization %", format: (v) => `${v}%` },
            ]);
            await generateReportPDF("Labour Utilization Report", headers, rows, `labour-utilization-${format(new Date(), "yyyy-MM-dd")}`);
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
                { key: "labourName", header: "Labour" },
                { key: "assignedDays", header: "Assigned Days" },
                { key: "utilizationPercent", header: "Utilization %" },
            ]);
            generateReportExcel("Labour Utilization Report", headers, rows, `labour-utilization-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("Excel exported successfully");
        }
        catch (error) {
            console.error(error);
            toast.error("Failed to export Excel");
        }
    };
    return (<div className="p-6 space-y-6">
            <ReportHeader title="Labour Utilization Report" description="Labour assignment metrics and utilization percentages" backHref="/reports" onExportPDF={handleExportPDF} onExportExcel={handleExportExcel}/>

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
                    <Label>Labour</Label>
                    {noLabourListAccess && <p className="text-xs text-muted-foreground">You do not have permission to view the labour list (Labours: View is required to filter by labourer).</p>}
                    <Select value={labourId} onValueChange={setLabourId}>
                        <SelectTrigger>
                            <SelectValue placeholder="All"/>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All</SelectItem>
                            {labourOptions.map((o) => (<SelectItem key={o.id} value={String(o.id)}>{o.labourType}</SelectItem>))}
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
                                    <TableHead className="h-10">Labour Name</TableHead>
                                    <TableHead className="h-10 text-center">Assigned Days</TableHead>
                                    <TableHead className="h-10 text-center">Worked Hours</TableHead>
                                    <TableHead className="h-10 text-center">Utilization %</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (<TableRow>
                                        <TableCell colSpan={4} className="h-24 text-center">Loading...</TableCell>
                                    </TableRow>) : reportError ? (<TableRow>
                                        <TableCell colSpan={4} className="h-24 text-center text-muted-foreground">{reportError.message}</TableCell>
                                    </TableRow>) : labourers.length === 0 ? (<TableRow>
                                        <TableCell colSpan={4} className="h-24 text-center">No labourers found.</TableCell>
                                    </TableRow>) : (labourers.map((labourer, idx) => (<TableRow key={idx} className="hover:bg-muted/40 border-border">
                                            <TableCell className="font-medium">{labourer.labourName}</TableCell>
                                            <TableCell className="text-center">{labourer.assignedDays}</TableCell>
                                            <TableCell className="text-center">{labourer.workedHours.toFixed(2)}</TableCell>
                                            <TableCell className="text-center font-medium">{labourer.utilizationPercent}%</TableCell>
                                        </TableRow>)))}
                            </TableBody>
                        </Table>
                    </div>

                    <div className="mt-4 px-4 pb-4 flex items-center justify-between text-sm text-muted-foreground">
                        <div>Showing {labourers.length} of {total} entries</div>
                        <div className="flex gap-2">
                            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                            <Button variant="outline" size="sm" disabled={page * perPage >= total} onClick={() => setPage((p) => p + 1)}>Next</Button>
                        </div>
                    </div>
                </CardContent>
            </Card>
        </div>);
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

export default function LabourUtilizationReportPage() {
    const { data: labourSettings, isLoading: settingsLoading } = useQuery({
        queryKey: ["labour-settings-public"],
        queryFn: () => fetch("/api/labours/settings").then((r) => (r.ok ? r.json() : { accessError: r.status })),
        staleTime: 0, refetchOnMount: "always",
    });
    if (settingsLoading) return null;
    if (labourSettings?.accessError) return <NoAccessNotice title="Labour Utilization Report" />;
    if (labourSettings?.labourMode !== "PERSON") return <PersonModeNotice title="Labour Utilization Report" />;
    return <LabourUtilizationInner />;
}
