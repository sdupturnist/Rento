"use client";
import { useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { Edit, Trash2, Eye, CheckCircle, Loader2, Undo2 } from "lucide-react";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, } from "@/app/Components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, } from "@/app/Components/ui/select";
import { toast } from "sonner";
import { StatusBadge } from "@/app/Components/common/StatusBadge";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { PaginationControls } from "@/app/Components/common/PaginationControls";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, } from "@/app/Components/ui/alert-dialog";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { useSettings } from "@/app/Components/providers/SettingsProvider";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

export function ExpenseList() {
    const queryClient = useQueryClient();
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);

    const { currencySymbol } = useSettings();
    const { can, loading: permsLoading } = usePermissions();
    const canView = can("Expenses", "View") || can("Maintenance", "View");
    const canEdit = can("Expenses", "Edit") || can("Maintenance", "Edit");
    const canDelete = can("Expenses", "Delete") || can("Maintenance", "Delete");

    // Filters
    const [statusFilter, setStatusFilter] = useState("all");
    const [dateFrom, setDateFrom] = useState("");
    const [dateTo, setDateTo] = useState("");

    const { data, isLoading: loading } = useQuery({
        queryKey: ["expenses", page, pageSize, statusFilter, dateFrom, dateTo],
        queryFn: async () => {
            const params = new URLSearchParams();
            params.append("page", page.toString());
            params.append("perPage", pageSize.toString());
            if (statusFilter !== "all") params.append("status", statusFilter);
            if (dateFrom) params.append("dateFrom", dateFrom);
            if (dateTo) params.append("dateTo", dateTo);
            const res = await fetch(`/api/expenses?${params.toString()}`);
            if (!res.ok) throw new Error("Failed to fetch expenses");
            return res.json();
        },
        enabled: !permsLoading && canView,
        refetchOnWindowFocus: true,
    });

    const expenses = data?.expenses || [];
    const total = data?.total || 0;

    // Delete handling
    const [recordToDelete, setRecordToDelete] = useState(null);
    const [updatingId, setUpdatingId] = useState(null);

    const { mutate: confirmExpenseMutation } = useMutation({
        mutationFn: async ({ id, status }) => {
            const res = await fetch(`/api/expenses/${id}/status`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status })
            });
            if (!res.ok) throw new Error(status === "DRAFT" ? "Failed to revert expense" : "Failed to confirm expense");
            return res.json();
        },
        onMutate: ({ id }) => setUpdatingId(id),
        onSuccess: async (_data, { status }) => {
            toast.success(status === "DRAFT" ? "Expense reverted to Draft" : "Expense confirmed");
            await queryClient.refetchQueries({
                queryKey: ["expenses"],
                exact: false,
            });
        },
        onError: (error) => toast.error(error.message),
        onSettled: () => setUpdatingId(null),
    });

    const confirmExpense = (id) => confirmExpenseMutation({ id, status: "CONFIRMED" });
    const revertExpense = (id) => confirmExpenseMutation({ id, status: "DRAFT" });

    const { mutate: deleteExpenseMutation, isPending: isDeleting } = useMutation({
        mutationFn: async (id) => {
            const res = await fetch(`/api/expenses/${id}`, { method: "DELETE" });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || "Error deleting record");
            return data;
        },
        onSuccess: async () => {
            toast.success("Expense record deleted");
            await queryClient.refetchQueries({
                queryKey: ["expenses"],
                exact: false,
            });
        },  
        onError: (error) => toast.error(error.message),
        onSettled: () => setRecordToDelete(null),
    });

    const confirmDelete = () => {
        if (!recordToDelete) return;
        deleteExpenseMutation(recordToDelete);
    };

    // "Category > Sub-category" when the expense is filed under a sub-category.
    const typeLabel = (record) => record.expenseType?.parentName ? `${record.expenseType.parentName} \u203a ${record.expenseType.name}` : (record.expenseType?.name || "-");

    if (permsLoading) {
        return <Card className="border-border"><CardHeader><CardTitle>Loading permissions...</CardTitle></CardHeader></Card>;
    }

    if (!canView) {
        return <div className="p-6 text-center text-muted-foreground">You do not have permission to view expenses.</div>;
    }

    return (
        <Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
            <CardHeader>
                <CardTitle>Expense Records</CardTitle>
                <CardDescription>
                    Manage operational expenses and miscellaneous costs.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <div className="flex flex-col md:flex-row gap-4 mb-6">
                    <div className="flex-1 grid grid-cols-2 md:grid-cols-4 gap-4">
                        <div className="space-y-1">
                            <span className="text-xs text-muted-foreground">Status</span>
                            <Select value={statusFilter} onValueChange={setStatusFilter}>
                                <SelectTrigger className="w-full bg-card">
                                    <SelectValue placeholder="All Status" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">All Status</SelectItem>
                                    <SelectItem value="DRAFT">Draft</SelectItem>
                                    <SelectItem value="CONFIRMED">Confirmed</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1">
                            <span className="text-xs text-muted-foreground">From Date</span>
                            <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="bg-card" />
                        </div>
                        <div className="space-y-1">
                            <span className="text-xs text-muted-foreground">To Date</span>
                            <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="bg-card" />
                        </div>
                        <div className="flex items-end">
                            <Button variant="outline" onClick={() => {
                                setStatusFilter("all");
                                setDateFrom("");
                                setDateTo("");
                            }} className="w-full">
                                Clear Filters
                            </Button>
                        </div>
                    </div>
                </div>

                {/* ── Mobile View (< md) ── */}
                <div className="block md:hidden space-y-3">
                    {loading ? (
                        <div className="py-12 text-center text-muted-foreground text-sm">Loading...</div>
                    ) : expenses.length === 0 ? (
                        <div className="py-12 text-center text-muted-foreground text-sm">No expense records found.</div>
                    ) : (
                        expenses.map((record) => (
                            <div
                                key={record.id}
                                className="rounded-lg border border-border bg-card p-4 space-y-3 hover:shadow-xs transition-shadow duration-150"
                            >
                                {/* Header row */}
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <div className="font-semibold text-foreground text-sm truncate">
                                            {record.expenseType?.name ? typeLabel(record) : "Miscellaneous"}
                                        </div>
                                        <div className="text-xs text-muted-foreground mt-0.5 font-mono">
                                            {record.expenseCode}
                                        </div>
                                    </div>
                                    <StatusBadge status={record.status} />
                                </div>

                                {/* Details */}
                                <div className="space-y-1 text-xs text-muted-foreground">
                                    <div>
                                        <span className="text-muted-foreground">Date:</span>{" "}
                                        <span className="font-medium text-foreground">
                                            {format(new Date(record.date), "dd/MM/yyyy")}
                                        </span>
                                    </div>
                                    {record.project?.name && (
                                        <div>
                                            <span className="text-muted-foreground">Project:</span>{" "}
                                            <span className="font-medium text-foreground">{record.project.name}</span>
                                        </div>
                                    )}
                                    {record.vehicle?.vehicleCode && (
                                        <div>
                                            <span className="text-muted-foreground">Vehicle:</span>{" "}
                                            <span className="font-medium text-foreground">{record.vehicle.vehicleCode}</span>
                                        </div>
                                    )}
                                    
                                    {/* Amount box */}
                                    <div className="flex items-center justify-between p-2 rounded-lg bg-muted/40 border border-border mt-2">
                                        <span className="text-xs text-muted-foreground">Amount:</span>
                                        <span className="text-sm font-bold text-foreground flex items-center gap-0.5">
                                            <CurrencySymbol symbol={currencySymbol} />
                                            {Number(record.vatApplicable ? record.totalAmount : record.amount || 0).toFixed(2)}
                                        </span>
                                    </div>
                                </div>

                                {/* Actions row */}
                                <div className="flex items-center justify-end gap-1 pt-1.5 border-t border-border">
                                    {canEdit && record.status === "DRAFT" && (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => confirmExpense(record.id)}
                                            disabled={updatingId === record.id}
                                            className="h-8 text-xs px-2 text-green-600 hover:text-green-700 hover:bg-green-50 dark:hover:bg-green-500/15 shrink-0"
                                        >
                                            {updatingId === record.id ? (
                                                <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
                                            ) : (
                                                <CheckCircle className="h-3.5 w-3.5 mr-1" />
                                            )}
                                            Confirm
                                        </Button>
                                    )}
                                    <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2">
                                        <Link href={`/expenses/${record.id}`}>
                                            <Eye className="h-3.5 w-3.5 mr-1" /> Details
                                        </Link>
                                    </Button>
                                    {canEdit && record.status === "CONFIRMED" && (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => revertExpense(record.id)}
                                            disabled={updatingId === record.id}
                                            className="h-8 text-xs px-2 text-amber-600 hover:text-amber-700 shrink-0"
                                            title="Confirmed expenses are locked. Revert to Draft to edit or delete."
                                        >
                                            {updatingId === record.id ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Undo2 className="h-3.5 w-3.5 mr-1" />}
                                            Revert
                                        </Button>
                                    )}
                                    {canEdit && record.status !== "CONFIRMED" && (
                                        <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2">
                                            <Link href={`/expenses/edit/${record.id}`}>
                                                <Edit className="h-3.5 w-3.5 mr-1" /> Edit
                                            </Link>
                                        </Button>
                                    )}
                                    {canDelete && record.status !== "CONFIRMED" && (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className="h-8 text-xs px-2 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/20"
                                            onClick={() => setRecordToDelete(record.id)}
                                        >
                                            <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete
                                        </Button>
                                    )}
                                </div>
                            </div>
                        ))
                    )}
                </div>

                {/* ── Desktop View (≥ md) ── */}
                <div className="hidden md:block rounded-xl border border-border overflow-hidden">
                    <Table>
                        <TableHeader className="bg-muted/40 hover:bg-muted/60">
                            <TableRow className="hover:bg-transparent border-border">
                                <TableHead>Code</TableHead>
                                <TableHead>Date</TableHead>
                                <TableHead>Type</TableHead>
                                <TableHead>Project</TableHead>
                                <TableHead>Vehicle</TableHead>
                                <TableHead>Amount</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead className="text-right">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {loading ? (
                                <TableRow><TableCell colSpan={8} className="h-24 text-center">Loading...</TableCell></TableRow>
                            ) : expenses.length === 0 ? (
                                <TableRow><TableCell colSpan={8} className="h-24 text-center">No expense records found.</TableCell></TableRow>
                            ) : (
                                expenses.map((record) => (
                                    <TableRow key={record.id} className="group hover:bg-muted/40 border-border transition-colors">
                                        <TableCell className="font-medium text-xs text-muted-foreground">
                                            {record.expenseCode}
                                        </TableCell>
                                        <TableCell>{format(new Date(record.date), "dd/MM/yyyy")}</TableCell>
                                        <TableCell>{typeLabel(record)}</TableCell>
                                        <TableCell>{record.project?.name || "-"}</TableCell>
                                        <TableCell>{record.vehicle?.vehicleCode || "-"}</TableCell>
                                        <TableCell>
                                            {record.amount ? (
                                                <span className="inline-flex items-center gap-1">
                                                    <CurrencySymbol symbol={currencySymbol} />
                                                    {Number(record.vatApplicable ? record.totalAmount : record.amount).toFixed(2)}
                                                    {!!record.vatApplicable && <span className="text-xs text-muted-foreground">incl. VAT {Number(record.vatAmount).toFixed(2)}</span>}
                                                </span>
                                            ) : "-"}
                                        </TableCell>
                                        <TableCell>
                                            <StatusBadge status={record.status} />
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end gap-2">
                                                {canEdit && record.status === "DRAFT" && (
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        title="Confirm Expense"
                                                        onClick={() => confirmExpense(record.id)}
                                                        disabled={updatingId === record.id}
                                                        className="text-green-600 hover:text-green-700 hover:bg-green-50 dark:hover:bg-green-500/15"
                                                    >
                                                        {updatingId === record.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                                                    </Button>
                                                )}
                                                <Link href={`/expenses/${record.id}`}>
                                                    <Button variant="ghost" size="icon" title="View Details">
                                                        <Eye className="h-4 w-4" />
                                                    </Button>
                                                </Link>
                                                {canEdit && record.status === "CONFIRMED" && (
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        title="Confirmed expenses are locked. Revert to Draft to edit or delete."
                                                        onClick={() => revertExpense(record.id)}
                                                        disabled={updatingId === record.id}
                                                        className="text-amber-600 hover:text-amber-700"
                                                    >
                                                        {updatingId === record.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
                                                    </Button>
                                                )}
                                                {canEdit && record.status !== "CONFIRMED" && (
                                                    <Link href={`/expenses/edit/${record.id}`}>
                                                        <Button variant="ghost" size="icon" title="Edit">
                                                            <Edit className="h-4 w-4" />
                                                        </Button>
                                                    </Link>
                                                )}
                                                {canDelete && record.status !== "CONFIRMED" && (
                                                    <Button variant="ghost" size="icon" onClick={() => setRecordToDelete(record.id)}>
                                                        <Trash2 className="h-4 w-4 text-red-500" />
                                                    </Button>
                                                )}
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))
                            )}
                        </TableBody>
                    </Table>
                </div>

                <PaginationControls
                    page={page}
                    pageSize={pageSize}
                    total={total}
                    onPageChange={setPage}
                    onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
                />
            </CardContent>

            <AlertDialog open={!!recordToDelete} onOpenChange={(open) => !open && setRecordToDelete(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This action cannot be undone. This will permanently delete the expense record.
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
        </Card>
    );
}
