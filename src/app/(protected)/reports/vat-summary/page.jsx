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
import { Card, CardContent } from "@/app/Components/ui/card";
import { toast } from "sonner";
import { generateReportPDF, generateReportExcel, formatDataForExport } from "@/app/lib/export-utils";
import { fetchAllReportRows } from "@/app/lib/report-export-fetch";
import { useSettings } from "@/app/Components/providers/SettingsProvider";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { Alert, AlertDescription } from "@/app/Components/ui/alert";
import { AlertCircle } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
export default function VATSummaryReportPage() {
    const { currencySymbol } = useSettings();
    const [page, setPage] = useState(1);
    const perPage = 50;
    const [dateFrom, setDateFrom] = useState(undefined);
    const [dateTo, setDateTo] = useState(undefined);
    const [customerId, setCustomerId] = useState("all");
    // "default" = server default (everything except DRAFT and CANCELLED).
    const [status, setStatus] = useState("default");

    const { data: customers = [] } = useQuery({
        queryKey: ["clients"],
        queryFn: async () => {
            const res = await fetch("/api/clients");
            const data = await res.json();
            return Array.isArray(data) ? data : [];
        },
    });

    // Same filters for the on-screen page and for the export (which walks every page).
    const buildReportParams = (pg, pp) => {
        const params = new URLSearchParams();
        params.append("page", pg.toString());
        params.append("perPage", pp.toString());
        // Local calendar day (format), not toISOString(): that shifts the day back in UTC+ zones.
        if (dateFrom) params.append("dateFrom", format(dateFrom, "yyyy-MM-dd"));
        if (dateTo) params.append("dateTo", format(dateTo, "yyyy-MM-dd"));
        if (status !== "default") params.append("status", status);
        if (customerId !== "all") params.append("customerId", customerId);
        return params;
    };
    const mapInvoiceRow = (inv) => ({
        ...inv,
        invoiceDate: inv.date ? new Date(inv.date).toISOString() : null,
        subtotal: Number(inv.subtotal || 0),
        vatAmount: Number(inv.vatAmount || 0),
        total: Number(inv.total || inv.grandTotal || 0),
    });
    // All rows for the current filters (not just the visible page), bounded at 10,000.
    const fetchExportRows = async () => {
        const { rows, truncated } = await fetchAllReportRows((pg, pp) => `/api/reports/vat-summary?${buildReportParams(pg, pp).toString()}`, "invoices");
        if (truncated) toast.warning("Export limited to the first 10,000 rows. Narrow the filters to export the rest.");
        return rows.map(mapInvoiceRow);
    };

    const { data: reportData, isLoading: loading } = useQuery({
        queryKey: ["report-vat-summary", page, dateFrom ? format(dateFrom, "yyyy-MM-dd") : null, dateTo ? format(dateTo, "yyyy-MM-dd") : null, customerId, status],
        queryFn: async () => {
            const res = await fetch(`/api/reports/vat-summary?${buildReportParams(page, perPage).toString()}`);
            if (res.status === 400) {
                return { invoices: [], total: 0, vatEnabled: false };
            }
            if (!res.ok) throw new Error("Failed to fetch report data");
            const data = await res.json();
            const mapped = (data.invoices || []).map(mapInvoiceRow);
            return { invoices: mapped, total: data.total || 0, totalVat: Number(data.totalVat || 0), totalSubtotal: Number(data.totalSubtotal || 0), totalGrand: Number(data.totalGrand || 0), vatEnabled: data.vatEnabled !== false };
        },
    });

    const invoices = reportData?.invoices || [];
    const total = reportData?.total || 0;
    const vatEnabled = reportData?.vatEnabled !== false;

    const clearFilters = () => {
        setDateFrom(undefined);
        setDateTo(undefined);
        setCustomerId("all");
        setStatus("default");
        setPage(1);
    };
    // The grand total across ALL invoices matching the applied filters, not just the current
    // page (invoices.reduce would silently understate it once results span multiple pages).
    const totalVAT = reportData?.totalVat ?? 0;
    const totalSubtotal = reportData?.totalSubtotal ?? 0;
    const totalGrand = reportData?.totalGrand ?? 0;
    if (!vatEnabled && !loading) {
        return (<div className="p-6 space-y-6">
                <ReportHeader title="VAT Summary Report" description="VAT breakdown by invoice" canExport={false}/>
                <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4"/>
                    <AlertDescription>
                        VAT is not enabled in company settings. Please enable VAT to view this report.
                    </AlertDescription>
                </Alert>
            </div>);
    }
    const handleExportPDF = async () => {
        try {
            const { headers, rows } = formatDataForExport(await fetchExportRows(), [
                { key: "invoiceNumber", header: "Invoice #" },
                { key: "invoiceDate", header: "Date", format: (v) => (v ? format(new Date(v), "dd MMM yyyy") : "-") },
                { key: "customer", header: "Customer", format: (v) => v.companyName },
                { key: "subtotal", header: "Subtotal", format: (v) => `${currencySymbol}${v.toFixed(2)}` },
                { key: "vatAmount", header: "VAT Amount", format: (v) => `${currencySymbol}${v.toFixed(2)}` },
                { key: "total", header: "Grand Total", format: (v) => `${currencySymbol}${v.toFixed(2)}` },
            ]);
            await generateReportPDF("VAT Summary Report", headers, rows, `vat-summary-${format(new Date(), "yyyy-MM-dd")}`);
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
                { key: "invoiceNumber", header: "Invoice #" },
                { key: "invoiceDate", header: "Date", format: (v) => (v ? format(new Date(v), "dd MMM yyyy") : "-") },
                { key: "customer", header: "Customer", format: (v) => v.companyName },
                { key: "subtotal", header: "Subtotal", format: (v) => v.toFixed(2) },
                { key: "vatAmount", header: "VAT Amount", format: (v) => v.toFixed(2) },
                { key: "total", header: "Grand Total", format: (v) => v.toFixed(2) },
            ]);
            generateReportExcel("VAT Summary Report", headers, rows, `vat-summary-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("Excel exported successfully");
        }
        catch (error) {
            console.error(error);
            toast.error("Failed to export Excel");
        }
    };
    return (<div className="p-6 space-y-6">
            <ReportHeader title="VAT Summary Report" description="Summary of VAT collected from invoices" onExportPDF={handleExportPDF} onExportExcel={handleExportExcel} backHref="/reports"/>

            <ReportFilterPanel onClear={clearFilters}>
                <div className="space-y-2">
                    <Label>From Date</Label>
                    <FormattedDatePicker value={dateFrom} onChange={setDateFrom} placeholder="Select start date"/>
                </div>
                <div className="space-y-2">
                    <Label>Customer</Label>
                    <Select value={customerId} onValueChange={setCustomerId}>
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
                    <Label>Status</Label>
                    <Select value={status} onValueChange={(val) => { setStatus(val); setPage(1); }}>
                        <SelectTrigger>
                            <SelectValue placeholder="Issued (excl. Draft/Cancelled)"/>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="default">Issued (excl. Draft/Cancelled)</SelectItem>
                            <SelectItem value="ALL">All statuses</SelectItem>
                            <SelectItem value="GENERATED">Generated</SelectItem>
                            <SelectItem value="SENT">Sent</SelectItem>
                            <SelectItem value="PAID">Paid</SelectItem>
                            <SelectItem value="DRAFT">Draft</SelectItem>
                            <SelectItem value="CANCELLED">Cancelled</SelectItem>
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-2">
                    <Label>To Date</Label>
                    <FormattedDatePicker value={dateTo} onChange={setDateTo} placeholder="Select end date"/>
                </div>
            </ReportFilterPanel>

            <Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
                <CardContent className="p-0">
                    <div className="rounded-xl border border-border overflow-hidden">
                        <Table>
                            <TableHeader className="bg-muted/40">
                                <TableRow className="hover:bg-transparent border-border">
                                    <TableHead className="h-10">Invoice #</TableHead>
                                    <TableHead className="h-10">Date</TableHead>
                                    <TableHead className="h-10">Customer</TableHead>
                                    <TableHead className="h-10">Tax Number</TableHead>
                                    <TableHead className="h-10 text-right">Subtotal</TableHead>
                                    <TableHead className="h-10 text-center">VAT %</TableHead>
                                    <TableHead className="h-10 text-right">VAT Amount</TableHead>
                                    <TableHead className="h-10 text-right">Total</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (<TableRow>
                                        <TableCell colSpan={8} className="h-24 text-center">Loading...</TableCell>
                                    </TableRow>) : invoices.length === 0 ? (<TableRow>
                                        <TableCell colSpan={8} className="h-24 text-center">No invoices found.</TableCell>
                                    </TableRow>) : (<>
                                        {invoices.map((invoice) => (<TableRow key={invoice.id} className="hover:bg-muted/40 border-border">
                                                <TableCell className="font-mono text-xs">{invoice.invoiceNumber}</TableCell>
                                                <TableCell>{format(new Date(invoice.invoiceDate), "dd MMM yyyy")}</TableCell>
                                                <TableCell className="max-w-[200px] truncate">{invoice.customer?.companyName || "—"}</TableCell>
                                                <TableCell className="font-mono text-xs">{invoice.customer?.trn || "-"}</TableCell>
                                                <TableCell className="text-right"><CurrencySymbol symbol={currencySymbol} />{invoice.subtotal.toFixed(2)}</TableCell>
                                                <TableCell className="text-center">{invoice.vatPercentage}%</TableCell>
                                                <TableCell className="text-right font-medium"><CurrencySymbol symbol={currencySymbol} />{invoice.vatAmount.toFixed(2)}</TableCell>
                                                <TableCell className="text-right font-bold"><CurrencySymbol symbol={currencySymbol} />{invoice.total.toFixed(2)}</TableCell>
                                            </TableRow>))}
                                        <TableRow className="bg-muted/50 font-bold">
                                            <TableCell colSpan={4} className="text-right">Totals (all {total} matching invoices):</TableCell>
                                            <TableCell className="text-right"><CurrencySymbol symbol={currencySymbol} />{totalSubtotal.toFixed(2)}</TableCell>
                                            <TableCell></TableCell>
                                            <TableCell className="text-right"><CurrencySymbol symbol={currencySymbol} />{totalVAT.toFixed(2)}</TableCell>
                                            <TableCell className="text-right"><CurrencySymbol symbol={currencySymbol} />{totalGrand.toFixed(2)}</TableCell>
                                        </TableRow>
                                    </>)}
                            </TableBody>
                        </Table>
                    </div>

                    <div className="mt-4 px-4 pb-4 flex items-center justify-between text-sm text-muted-foreground">
                        <div>Showing {invoices.length} of {total} entries</div>
                        <div className="flex gap-2">
                            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                            <Button variant="outline" size="sm" disabled={invoices.length < perPage} onClick={() => setPage((p) => p + 1)}>Next</Button>
                        </div>
                    </div>
                </CardContent>
            </Card>
        </div>);
}
