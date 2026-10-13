"use client";
import { useQueryClient } from "@tanstack/react-query";
import { truncateString } from "@/app/lib/utils";
import { useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { Badge } from "@/app/Components/ui/badge";
import { StatusBadge } from "@/app/Components/common/StatusBadge";
import { Button } from "@/app/Components/ui/button";
import { Trash2, Eye, FileText } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, } from "@/app/Components/ui/alert-dialog";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { PaginationControls } from "@/app/Components/common/PaginationControls";
import { AssignmentQuickViewDialog } from "@/app/Components/assignments/AssignmentQuickViewDialog";
import { CustomerLink } from "@/app/Components/customers/CustomerLink";
import { ProjectLink } from "@/app/Components/projects/ProjectLink";
import { InvoiceQuickViewDialog } from "@/app/Components/invoices/InvoiceQuickViewDialog";

/** The invoice a timesheet was billed on, as a small chip under the Invoiced badge.
 * Opens the invoice quick-view popup. Plain text when the user can't view invoices. */
function InvoiceChip({ invoice, canViewInvoice, onSelect }) {
    if (!invoice) return null;
    const content = (<>
        <FileText className="h-3 w-3" />
        <span className="font-mono">{invoice.invoiceNumber}</span>
    </>);
    if (!canViewInvoice) {
        return <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">{content}</span>;
    }
    return (
        <button type="button" onClick={() => onSelect(invoice.id)} title="View invoice details"
            className="inline-flex items-center gap-1 rounded-md px-1 -mx-1 text-[11px] text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {content}
        </button>
    );
}

/** Renders each linked assignment's code as its own clickable link (comma-separated),
 * opening the assignment quick-view popup instead of navigating away. */
function AssignmentCodeLinks({ assignments, onSelect }) {
    if (!assignments || assignments.length === 0) return <>-</>;
    return assignments.map((a, i) => (
        <span key={a.id}>
            <button type="button" onClick={() => onSelect(a.id)} className="text-blue-600 hover:underline">
                {a.assignmentCode}
            </button>
            {i < assignments.length - 1 ? ", " : ""}
        </span>
    ));
}

export function TimesheetTable({ data, total, page, pageSize, filterParams = {} }) {
    const router = useRouter();
    const queryClient = useQueryClient();
    const [deleteId, setDeleteId] = useState(null);
    const [deleting, setDeleting] = useState(false);
    const { can, loading: permsLoading } = usePermissions();
    const canView = can("Timesheet", "View");
    const canEdit = can("Timesheet", "Edit");
    const canDelete = can("Timesheet", "Delete");
    const canViewInvoice = can("Invoices", "View");
    const [quickViewAssignmentId, setQuickViewAssignmentId] = useState(null);
    const [quickViewInvoiceId, setQuickViewInvoiceId] = useState(null);

    const handleDelete = async () => {
        if (!deleteId)
            return;
        setDeleting(true);
        try {
            const res = await fetch(`/api/timesheets/${deleteId}`, {
                method: "DELETE"
            });
            if (res.ok) {
                toast.success("Timesheet deleted successfully.");
                queryClient.invalidateQueries({ queryKey: ["timesheets"] });
                queryClient.invalidateQueries({ queryKey: ["uninvoiced-timesheets"] });
                queryClient.invalidateQueries({ queryKey: ["assignments-for-timesheet"] });
                router.refresh();
            }
            else {
                const err = await res.json();
                toast.error(err.error || "Failed to delete");
            }
        }
        catch (error) {
            console.error(error);
            toast.error("Failed to delete");
        }
        finally {
            setDeleting(false);
            setDeleteId(null);
        }
    };

    if (permsLoading) {
        return <div>Loading permissions...</div>;
    }
    if (!canView) {
        return <div className="p-4 text-center text-muted-foreground">You do not have permission to view timesheets.</div>;
    }

    const goToPage = (nextPage, nextPageSize = pageSize) => {
        const params = new URLSearchParams();
        if (filterParams.q) params.set("q", filterParams.q);
        if (filterParams.from) params.set("from", filterParams.from);
        if (filterParams.to) params.set("to", filterParams.to);
        params.set("page", String(nextPage));
        params.set("pageSize", String(nextPageSize));
        router.push(`/timesheets?${params.toString()}`);
    };

    return (<>
        {/* ── Mobile View (< md) ── */}
        <div className="block md:hidden space-y-3">
            {data.length === 0 ? (
                <div className="py-12 text-center text-muted-foreground text-sm bg-muted/30 rounded-xl border border-dashed border-border">
                    No timesheets found.
                </div>
            ) : (
                data.map((item) => (
                    <div
                        key={item.id}
                        className="rounded-lg border border-border bg-card p-4 space-y-3 hover:shadow-xs transition-shadow duration-150"
                    >
                        {/* Header row */}
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                                <div className="font-semibold text-foreground text-sm truncate">
                                    {item.isInternal
                                        ? <span className="text-muted-foreground italic text-xs">Internal</span>
                                        : item.customer ? (
                                            <CustomerLink customerId={item.customerId} className="hover:underline text-left">{item.customer.companyName}</CustomerLink>
                                        ) : "—"
                                    }
                                </div>
                                <div className="text-xs text-muted-foreground mt-0.5 font-mono">
                                    {item.timesheetCode}
                                </div>
                            </div>
                            <div className="flex flex-col gap-1 items-end shrink-0">
                                {item.status === "INVOICED" ? (
                                    <>
                                        <StatusBadge status="INVOICED" />
                                        <InvoiceChip invoice={item.invoice} canViewInvoice={canViewInvoice} onSelect={setQuickViewInvoiceId} />
                                    </>
                                ) : item.approvedAt ? (
                                    <Badge variant="outline" className="bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 border-emerald-200 dark:border-emerald-500/30 font-medium text-[10px] py-0 px-1">
                                        Approved
                                    </Badge>
                                ) : (
                                    <StatusBadge status={item.status} />
                                )}
                            </div>
                        </div>

                        {/* Details */}
                        <div className="space-y-1.5 text-xs text-muted-foreground">
                            {item.project?.name && (
                                <div>
                                    <span className="text-muted-foreground font-normal">Project:</span>{" "}
                                    <ProjectLink projectId={item.projectId} className="font-medium text-blue-600 dark:text-blue-400 hover:underline">{item.project.name}</ProjectLink>
                                </div>
                            )}
                            {item.assignments?.length > 0 && (
                                <div>
                                    <span className="text-muted-foreground font-normal">Assignment:</span>{" "}
                                    <span className="font-medium text-foreground">
                                        <AssignmentCodeLinks assignments={item.assignments} onSelect={setQuickViewAssignmentId} />
                                    </span>
                                </div>
                            )}
                            <div>
                                <span className="text-muted-foreground font-normal">Period:</span>{" "}
                                <span className="font-medium text-foreground">
                                    {format(new Date(item.periodStart), "dd MMM yyyy")} - {format(new Date(item.periodEnd), "dd MMM yyyy")}
                                </span>
                            </div>
                            <div className="grid grid-cols-3 gap-2 pt-1 border-t border-border">
                                <div className="text-center bg-muted/40 p-1.5 rounded">
                                    <span className="text-[10px] text-muted-foreground block uppercase">Vehicles</span>
                                    <span className="font-bold text-foreground">{item.totalVehicles}</span>
                                </div>
                                <div className="text-center bg-muted/40 p-1.5 rounded">
                                    <span className="text-[10px] text-muted-foreground block uppercase">Operators</span>
                                    <span className="font-bold text-foreground">{item.totalOperators}</span>
                                </div>
                                <div className="text-center bg-muted/40 p-1.5 rounded">
                                    <span className="text-[10px] text-muted-foreground block uppercase font-medium">Hours</span>
                                    <span className="font-bold text-primary">{item.totalHours.toFixed(1)}</span>
                                </div>
                            </div>
                        </div>

                        {/* Actions & Generated info */}
                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
                            <span className="text-[10px] text-muted-foreground">
                                Gen: {format(new Date(item.generatedAt), "MMM dd, HH:mm")}
                            </span>
                            <div className="flex items-center gap-1">
                                <Button variant="ghost" size="icon" asChild className="h-8 w-8" title="View">
                                    <Link href={`/timesheets/${item.id}`}>
                                        <Eye className="h-4 w-4" />
                                    </Link>
                                </Button>
                                {canDelete && item.status !== "INVOICED" && (
                                    <Button variant="ghost" size="icon" className="h-8 w-8 text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-500/15" title="Delete" onClick={() => setDeleteId(item.id)}>
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                )}
                            </div>
                        </div>
                    </div>
                ))
            )}
        </div>

        {/* ── Desktop View (≥ md) ── */}
        <div className="hidden md:block rounded-md border">
            <Table>
                <TableHeader>
                    <TableRow>
                        <TableHead>Timesheet ID</TableHead>
                        <TableHead>Customer</TableHead>
                        <TableHead>Project</TableHead>
                        <TableHead>Assignment</TableHead>
                        <TableHead>Period</TableHead>
                        <TableHead className="text-center">Vehicles</TableHead>
                        <TableHead className="text-center">Operators</TableHead>
                        <TableHead className="text-right">Total Hours</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Generated</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {data.length === 0 ? (<TableRow>
                        <TableCell colSpan={11} className="h-24 text-center">
                            No timesheets found.
                        </TableCell>
                    </TableRow>) : (data.map((item) => (<TableRow key={item.id}>
                        <TableCell className="font-medium">
                            <span>{item.timesheetCode}</span>
                        </TableCell>
                        <TableCell title={item.customer?.companyName ?? "Internal"}>
                            {item.isInternal
                                ? <span className="text-muted-foreground italic text-xs">Internal</span>
                                : item.customer ? (
                                    <CustomerLink customerId={item.customerId}>{truncateString(item.customer.companyName, 20)}</CustomerLink>
                                ) : "—"
                            }
                        </TableCell>
                        <TableCell title={item.project?.name}>
                            {item.project ? (
                                <ProjectLink projectId={item.projectId}>{truncateString(item.project.name, 20)}</ProjectLink>
                            ) : "-"}
                        </TableCell>
                        <TableCell title={item.assignmentCodes}>
                            <AssignmentCodeLinks assignments={item.assignments} onSelect={setQuickViewAssignmentId} />
                        </TableCell>
                        <TableCell>
                            <div className="text-xs">
                                {format(new Date(item.periodStart), "dd MMM yyyy")}
                                <br />
                                <span className="text-muted-foreground">to</span>{" "}
                                {format(new Date(item.periodEnd), "dd MMM yyyy")}
                            </div>
                        </TableCell>
                        <TableCell className="text-center">{item.totalVehicles}</TableCell>
                        <TableCell className="text-center">{item.totalOperators}</TableCell>
                        <TableCell className="text-right font-medium">{item.totalHours.toFixed(1)}</TableCell>
                        <TableCell>
                            <div className="flex flex-col gap-1 items-start">
                                {item.status === "INVOICED" ? (
                                    <>
                                        <StatusBadge status="INVOICED" />
                                        <InvoiceChip invoice={item.invoice} canViewInvoice={canViewInvoice} onSelect={setQuickViewInvoiceId} />
                                    </>
                                ) : item.approvedAt ? (
                                    <Badge variant="outline" className="bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 border-emerald-200 dark:border-emerald-500/30 font-medium">
                                        Approved
                                    </Badge>
                                ) : (
                                    <StatusBadge status={item.status} />
                                )}
                            </div>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                            {format(new Date(item.generatedAt), "MMM dd, HH:mm")}
                        </TableCell>
                        <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-1">
                                <Button variant="ghost" size="icon" className="h-8 w-8" title="View Details" onClick={() => router.push(`/timesheets/${item.id}`)}>
                                    <Eye className="h-4 w-4" />
                                </Button>
                                {canDelete && item.status !== "INVOICED" && (
                                    <Button variant="ghost" size="icon" className="h-8 w-8 text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-500/15" title="Delete" onClick={() => setDeleteId(item.id)}>
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                )}
                            </div>
                        </TableCell>
                    </TableRow>)))}
                </TableBody>
            </Table>
        </div>
        <div className="mt-3">
            <PaginationControls
                page={page}
                pageSize={pageSize}
                total={total}
                onPageChange={(nextPage) => goToPage(nextPage)}
                onPageSizeChange={(nextPageSize) => goToPage(1, nextPageSize)}
            />
        </div>

        <AlertDialog open={!!deleteId} onOpenChange={(open) => !open && setDeleteId(null)}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                    <AlertDialogDescription>
                        This action cannot be undone. This will permanently delete the timesheet and its calculated lines.
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={handleDelete} className="bg-red-600 hover:bg-red-700">
                        {deleting ? "Deleting..." : "Delete Timesheet"}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
        <InvoiceQuickViewDialog
            invoiceId={quickViewInvoiceId}
            open={!!quickViewInvoiceId}
            onOpenChange={(open) => !open && setQuickViewInvoiceId(null)}
        />
        <AssignmentQuickViewDialog
            assignmentId={quickViewAssignmentId}
            open={!!quickViewAssignmentId}
            onOpenChange={(open) => !open && setQuickViewAssignmentId(null)}
        />
    </>);
}
