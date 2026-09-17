"use client";
import { truncateString } from "@/app/lib/utils";
import { useState, useEffect } from "react";
import { format } from "date-fns";
import { Eye, Trash2, Search, Pencil } from "lucide-react";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, } from "@/app/Components/ui/table";
import { Badge } from "@/app/Components/ui/badge";
import { StatusBadge } from "@/app/Components/common/StatusBadge";
import Link from "next/link";
import { toast } from "sonner";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { PaginationControls } from "@/app/Components/common/PaginationControls";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, } from "@/app/Components/ui/alert-dialog";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { useSettings } from "@/app/Components/providers/SettingsProvider";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { TimesheetQuickViewDialog } from "@/app/Components/timesheets/TimesheetQuickViewDialog";
import { CustomerLink } from "@/app/Components/customers/CustomerLink";
import { ProjectLink } from "@/app/Components/projects/ProjectLink";

export function InvoiceList() {
    const queryClient = useQueryClient();
    const [searchTerm, setSearchTerm] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(10);
    const { can, loading: permsLoading } = usePermissions();
    const { currencySymbol } = useSettings();
    const canView = can("Invoices", "View");
    const canEdit = can("Invoices", "Edit");
    const canDelete = can("Invoices", "Delete");
    const [quickViewTimesheetId, setQuickViewTimesheetId] = useState(null);

    useEffect(() => {
        const t = setTimeout(() => { setDebouncedSearch(searchTerm); setPage(1); }, 300);
        return () => clearTimeout(t);
    }, [searchTerm]);

    // Refetch when tab regains focus (catches navigating back from create/detail pages)
    useEffect(() => {
        const handleFocus = () => {
            queryClient.invalidateQueries({ queryKey: ["invoices-list"], refetchType: "all" });
        };
        window.addEventListener("focus", handleFocus);
        return () => window.removeEventListener("focus", handleFocus);
    }, [queryClient]);

    const { data: result = { data: [], total: 0 }, isLoading: loading } = useQuery({
        queryKey: ["invoices-list", page, pageSize, debouncedSearch],
        queryFn: async () => {
            const params = new URLSearchParams({ page, perPage: pageSize });
            if (debouncedSearch) params.set("search", debouncedSearch);
            const response = await fetch(`/api/invoices?${params}`);
            if (!response.ok) throw new Error("Failed to load invoices");
            return response.json();
        },
        enabled: !permsLoading && canView,
        staleTime: 0,
        refetchOnWindowFocus: true,
        placeholderData: keepPreviousData,
    });
    const invoices = result.data || [];
    const total = result.total || 0;

    const [invoiceToDelete, setInvoiceToDelete] = useState(null);

    const { mutate: deleteInvoice } = useMutation({
        mutationFn: async (id) => {
            const response = await fetch(`/api/invoices/${id}`, { method: "DELETE" });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "Failed to delete invoice");
            return data;
        },
        onSuccess: () => {
            toast.success("Invoice deleted successfully. Linked timesheet unlocked.");
            queryClient.invalidateQueries({ queryKey: ["invoices-list"], refetchType: "all" });
            queryClient.invalidateQueries({ queryKey: ["timesheets"], refetchType: "all" });
            queryClient.invalidateQueries({ queryKey: ["uninvoiced-timesheets"], refetchType: "all" });
        },
        onError: (error) => {
            toast.error(error.message);
        },
        onSettled: () => {
            setInvoiceToDelete(null);
        }
    });

    const confirmDelete = () => {
        if (!invoiceToDelete) return;
        deleteInvoice(invoiceToDelete);
    };

    if (permsLoading)
        return <div>Loading permissions...</div>;
    if (!canView)
        return <div className="p-6 text-center text-muted-foreground">You do not have permission to view invoices.</div>;
    if (loading)
        return <div>Loading invoices...</div>;

    return (<Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
            <CardHeader className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 pb-4">
                <div className="space-y-1">
                    <CardTitle>Invoices</CardTitle>
                    <CardDescription>
                        Manage your billing documents.
                    </CardDescription>
                </div>
                <div className="flex gap-2">
                    <div className="relative w-full sm:w-auto">
                        <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"/>
                        <Input placeholder="Search invoices..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-9 w-full sm:w-[250px] rounded-lg"/>
                    </div>
                </div>
            </CardHeader>
            <CardContent>
                {/* ── Mobile View (< md) ── */}
                <div className="block md:hidden space-y-3">
                    {invoices.length === 0 ? (
                        <div className="py-12 text-center text-muted-foreground text-sm bg-muted/30 rounded-xl border border-dashed border-border">
                            No invoices found.
                        </div>
                    ) : (
                        invoices.map((invoice) => (
                            <div
                                key={invoice.id}
                                className="rounded-lg border border-border bg-card p-4 space-y-3 hover:shadow-xs transition-shadow duration-150"
                            >
                                {/* Header row */}
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <div className="font-semibold text-foreground text-sm truncate flex items-center gap-1.5">
                                            {invoice.customer ? (
                                                <CustomerLink customerId={invoice.customerId} className="hover:underline text-left">{invoice.customer.companyName}</CustomerLink>
                                            ) : <span className="italic text-muted-foreground">Internal</span>}
                                            {invoice.sentAt && (
                                                <Badge variant="outline" className="border-green-600 text-green-700 dark:text-green-400">Sent</Badge>
                                            )}
                                        </div>
                                        <div className="text-xs text-muted-foreground mt-0.5 font-mono">
                                            {invoice.invoiceNumber}
                                        </div>
                                    </div>
                                    <StatusBadge status={invoice.status} />
                                </div>

                                {/* Details */}
                                <div className="space-y-1.5 text-xs text-muted-foreground">
                                    {invoice.project?.name && (
                                        <div>
                                            <span className="text-muted-foreground">Project:</span>{" "}
                                            <ProjectLink projectId={invoice.projectId} className="font-medium text-blue-600 dark:text-blue-400 hover:underline">{invoice.project.name}</ProjectLink>
                                        </div>
                                    )}
                                    {(invoice.timesheets?.length > 0 || invoice.timesheet) && (
                                        <div>
                                            <span className="text-muted-foreground">Timesheet{(invoice.timesheets?.length || 0) > 1 ? "s" : ""}:</span>{" "}
                                            {(invoice.timesheets?.length > 0 ? invoice.timesheets : [invoice.timesheet]).map((ts, i, arr) => (
                                                <span key={ts.id}>
                                                    <button type="button" onClick={() => setQuickViewTimesheetId(ts.id)} className="text-blue-600 hover:underline font-medium">
                                                        {ts.timesheetCode}
                                                    </button>
                                                    {i < arr.length - 1 ? ", " : ""}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                    <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                                        <div>
                                            <span className="text-muted-foreground">Date:</span>{" "}
                                            <span className="font-medium text-foreground">
                                                {format(new Date(invoice.date), "MMM d, yyyy")}
                                            </span>
                                        </div>
                                        {invoice.dueDate && (
                                            <div>
                                                <span className="text-muted-foreground">Due:</span>{" "}
                                                <span className="font-medium text-foreground">
                                                    {format(new Date(invoice.dueDate), "MMM d, yyyy")}
                                                </span>
                                            </div>
                                        )}
                                    </div>

                                    {/* Amount row */}
                                    <div className="flex items-center justify-between p-2 rounded-lg bg-muted/40 border border-border">
                                        <span className="text-xs text-muted-foreground">Total Amount:</span>
                                        <span className="text-sm font-bold text-foreground flex items-center gap-0.5">
                                            <CurrencySymbol symbol={currencySymbol} />
                                            {new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2 }).format(invoice.totalAmount)}
                                        </span>
                                    </div>
                                </div>

                                {/* Actions row */}
                                <div className="flex items-center justify-end gap-1.5 pt-1.5 border-t border-border/80">
                                    {canView && (
                                        <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2">
                                            <Link href={`/invoices/${invoice.id}`}>
                                                <Eye className="h-3.5 w-3.5 mr-1" /> View
                                            </Link>
                                        </Button>
                                    )}
                                    {canEdit && (
                                        <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2">
                                            <Link href={`/invoices/${invoice.id}/edit`}>
                                                <Pencil className="h-3.5 w-3.5 mr-1" /> Edit
                                            </Link>
                                        </Button>
                                    )}
                                    {canDelete && (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className="h-8 text-xs px-2 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/20"
                                            onClick={() => setInvoiceToDelete(invoice.id)}
                                        >
                                            <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete
                                        </Button>
                                    )}
                                </div>
                            </div>
                        )
                    ))}
                </div>

                {/* ── Desktop View (≥ md) ── */}
                <div className="hidden md:block rounded-xl border border-border overflow-hidden">
                    <Table>
                        <TableHeader className="bg-muted/40 hover:bg-muted/60">
                            <TableRow className="hover:bg-transparent border-border">
                                <TableHead className="h-10">Invoice #</TableHead>
                                <TableHead className="h-10">Date</TableHead>
                                <TableHead className="h-10">Customer</TableHead>
                                <TableHead className="h-10">Project</TableHead>
                                <TableHead className="h-10">Timesheet</TableHead>
                                <TableHead className="h-10">Due Date</TableHead>
                                <TableHead className="h-10 text-right">Amount</TableHead>
                                <TableHead className="h-10">Status</TableHead>
                                <TableHead className="h-10 text-right">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {invoices.length === 0 ? (<TableRow>
                                    <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">
                                        No invoices found.
                                    </TableCell>
                                </TableRow>) : (invoices.map((invoice) => (<TableRow key={invoice.id} className="group hover:bg-muted/40 border-border transition-colors">
                                        <TableCell className="font-medium">
                                            <div className="flex items-center gap-1.5">
                                                {invoice.invoiceNumber}
                                                {invoice.sentAt && (
                                                    <Badge variant="outline" className="border-green-600 text-green-700 dark:text-green-400">Sent</Badge>
                                                )}
                                            </div>
                                        </TableCell>
                                        <TableCell>{format(new Date(invoice.date), "MMM d, yyyy")}</TableCell>
                                        <TableCell title={invoice.customer?.companyName}>
                                            {invoice.customer ? (
                                                <CustomerLink customerId={invoice.customerId}>{truncateString(invoice.customer.companyName, 20)}</CustomerLink>
                                            ) : "—"}
                                        </TableCell>
                                        <TableCell title={invoice.project?.name}>
                                            {invoice.project ? (
                                                <ProjectLink projectId={invoice.projectId}>{truncateString(invoice.project.name, 20)}</ProjectLink>
                                            ) : "-"}
                                        </TableCell>
                                        <TableCell title={(invoice.timesheets?.length > 0 ? invoice.timesheets : [invoice.timesheet].filter(Boolean)).map(t => t.timesheetCode).join(", ")}>
                                            {(invoice.timesheets?.length > 0 || invoice.timesheet) ? (
                                                (invoice.timesheets?.length > 0 ? invoice.timesheets : [invoice.timesheet]).map((ts, i, arr) => (
                                                    <span key={ts.id}>
                                                        <button type="button" onClick={() => setQuickViewTimesheetId(ts.id)} className="text-blue-600 hover:underline">
                                                            {ts.timesheetCode}
                                                        </button>
                                                        {i < arr.length - 1 ? ", " : ""}
                                                    </span>
                                                ))
                                            ) : "-"}
                                        </TableCell>
                                        <TableCell>
                                            {invoice.dueDate ? format(new Date(invoice.dueDate), "MMM d, yyyy") : "-"}
                                        </TableCell>
                                        <TableCell className="text-right font-bold">
                                            <span className="inline-flex items-center gap-0.5">
                                                <CurrencySymbol symbol={currencySymbol} />
                                                {new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2 }).format(invoice.totalAmount)}
                                            </span>
                                        </TableCell>
                                        <TableCell>
                                            <StatusBadge status={invoice.status} />
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end gap-1">
                                                {canView && (<Button variant="ghost" size="icon" asChild>
                                                        <Link href={`/invoices/${invoice.id}`}>
                                                            <Eye className="h-4 w-4"/>
                                                        </Link>
                                                    </Button>)}
                                                {canEdit && (<Button variant="ghost" size="icon" asChild>
                                                        <Link href={`/invoices/${invoice.id}/edit`}>
                                                            <Pencil className="h-4 w-4"/>
                                                        </Link>
                                                    </Button>)}
                                                {canDelete && (<Button variant="ghost" size="icon" onClick={() => setInvoiceToDelete(invoice.id)} className="text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-500/15">
                                                        <Trash2 className="h-4 w-4"/>
                                                    </Button>)}
                                            </div>
                                        </TableCell>
                                    </TableRow>)))}
                        </TableBody>
                    </Table>
                </div>
                <PaginationControls page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize}/>
            </CardContent>
            <AlertDialog open={!!invoiceToDelete} onOpenChange={(open) => !open && setInvoiceToDelete(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete Invoice?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This will permanently delete the invoice and unlock the linked timesheet. This action cannot be undone.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={confirmDelete} className="bg-red-600 hover:bg-red-700">
                            Delete Permanently
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            <TimesheetQuickViewDialog
                timesheetId={quickViewTimesheetId}
                open={!!quickViewTimesheetId}
                onOpenChange={(open) => !open && setQuickViewTimesheetId(null)}
            />
        </Card>);
}