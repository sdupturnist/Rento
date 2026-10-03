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

export default function OperatorUtilizationReportPage() {
    const [page, setPage] = useState(1);
    const perPage = 50;
    const [dateFrom, setDateFrom] = useState(undefined);
    const [dateTo, setDateTo] = useState(undefined);
    const [operatorId, setOperatorId] = useState("all");

    // A role with Reports:View but no Operators:View gets a 403 object (never an array) here.
    const { data: operatorOptionsData, error: operatorOptionsError } = useQuery({
        queryKey: ["operators"],
        queryFn: async () => {
            const res = await fetch("/api/operators");
            if (res.status === 403) throw new Error("NO_ACCESS");
            const json = await res.json().catch(() => []);
            return Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : [];
        },
        retry: false,
        staleTime: 30 * 1000,
    });
    const operatorOptions = Array.isArray(operatorOptionsData) ? operatorOptionsData : [];
    const noOperatorListAccess = operatorOptionsError?.message === "NO_ACCESS";

    // Query for utilization report data
    // Same filters for the on-screen page and for the export (which walks every page).
    const buildReportParams = (pg, pp) => {
        const params = new URLSearchParams();
        params.append("page", pg.toString());
        params.append("perPage", pp.toString());
        if (dateFrom) params.append("dateFrom", dateFrom.toISOString());
        if (dateTo) params.append("dateTo", dateTo.toISOString());
        if (operatorId !== "all") params.append("operatorId", operatorId);
        return params;
    };
    // All rows for the current filters (not just the visible page), bounded at 10,000.
    const fetchExportRows = async () => {
        const { rows, truncated } = await fetchAllReportRows((pg, pp) => `/api/reports/operator-utilization?${buildReportParams(pg, pp).toString()}`, "operators");
        if (truncated) toast.warning("Export limited to the first 10,000 rows. Narrow the filters to export the rest.");
        return rows;
    };

    const { data, isLoading: loading } = useQuery({
        queryKey: ["report", "operator-utilization", page, dateFrom, dateTo, operatorId],
        queryFn: async () => {
            const res = await fetch(`/api/reports/operator-utilization?${buildReportParams(page, perPage).toString()}`);
            if (!res.ok) throw new Error("Failed to fetch report data");
            return res.json();
        },
        staleTime: 60 * 1000,
    });

    const operators = Array.isArray(data?.operators) ? data.operators : [];
    const total = data?.total || 0;

    const clearFilters = () => {
        setDateFrom(undefined);
        setDateTo(undefined);
        setOperatorId("all");
        setPage(1);
    };
    const handleExportPDF = async () => {
        try {
            const { headers, rows } = formatDataForExport(await fetchExportRows(), [
                { key: "operatorName", header: "Operator" },
                { key: "assignedDays", header: "Assigned Days" },
                { key: "utilizationPercent", header: "Utilization %", format: (v) => `${v}%` },
            ]);
            await generateReportPDF("Operator Utilization Report", headers, rows, `operator-utilization-${format(new Date(), "yyyy-MM-dd")}`);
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
                { key: "operatorName", header: "Operator" },
                { key: "assignedDays", header: "Assigned Days" },
                { key: "utilizationPercent", header: "Utilization %" },
            ]);
            generateReportExcel("Operator Utilization Report", headers, rows, `operator-utilization-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("Excel exported successfully");
        }
        catch (error) {
            console.error(error);
            toast.error("Failed to export Excel");
        }
    };
    return (<div className="p-6 space-y-6">
            <ReportHeader title="Operator Utilization Report" description="Operator assignment metrics and utilization percentages" backHref="/reports" onExportPDF={handleExportPDF} onExportExcel={handleExportExcel}/>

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
                    <Label>Operator</Label>
                    <Select value={operatorId} onValueChange={setOperatorId}>
                        <SelectTrigger>
                            <SelectValue placeholder="All"/>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All</SelectItem>
                            {operatorOptions.map((o) => (<SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>))}
                        </SelectContent>
                    </Select>
                    {noOperatorListAccess && <p className="text-xs text-muted-foreground">You do not have permission to view the operator list (Operators: View is required to pick an operator).</p>}
                </div>
            </ReportFilterPanel>

            <Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
                <CardContent className="p-0">
                    <div className="rounded-xl border border-border overflow-hidden">
                        <Table>
                            <TableHeader className="bg-muted/40">
                                <TableRow className="hover:bg-transparent border-border">
                                    <TableHead className="h-10">Operator Name</TableHead>
                                    <TableHead className="h-10 text-center">Assigned Days</TableHead>
                                    <TableHead className="h-10 text-center">Worked Hours</TableHead>
                                    <TableHead className="h-10 text-center">Utilization %</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (<TableRow>
                                        <TableCell colSpan={4} className="h-24 text-center">Loading...</TableCell>
                                    </TableRow>) : operators.length === 0 ? (<TableRow>
                                        <TableCell colSpan={4} className="h-24 text-center">No operators found.</TableCell>
                                    </TableRow>) : (operators.map((operator, idx) => (<TableRow key={idx} className="hover:bg-muted/40 border-border">
                                            <TableCell className="font-medium">{operator.operatorName}</TableCell>
                                            <TableCell className="text-center">{operator.assignedDays}</TableCell>
                                            <TableCell className="text-center">{operator.workedHours.toFixed(2)}</TableCell>
                                            <TableCell className="text-center font-medium">{operator.utilizationPercent}%</TableCell>
                                        </TableRow>)))}
                            </TableBody>
                        </Table>
                    </div>

                    <div className="mt-4 px-4 pb-4 flex items-center justify-between text-sm text-muted-foreground">
                        <div>Showing {operators.length} of {total} entries</div>
                        <div className="flex gap-2">
                            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                            <Button variant="outline" size="sm" disabled={page * perPage >= total} onClick={() => setPage((p) => p + 1)}>Next</Button>
                        </div>
                    </div>
                </CardContent>
            </Card>
        </div>);
}
