"use client";
import { truncateString } from "@/app/lib/utils";
import { useState, useEffect } from "react";
import { format } from "date-fns";
import { Eye, Pencil, Trash2, Search } from "lucide-react";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, } from "@/app/Components/ui/table";
import { Badge } from "@/app/Components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, } from "@/app/Components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, } from "@/app/Components/ui/alert-dialog";
import { toast } from "sonner";
import Link from "next/link";
import { PaginationControls } from "@/app/Components/common/PaginationControls";
import { StatusBadge } from "@/app/Components/common/StatusBadge";
import { TimesheetCoverageRing } from "@/app/Components/common/TimesheetCoverageRing";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { CustomerLink } from "@/app/Components/customers/CustomerLink";
import { ProjectLink } from "@/app/Components/projects/ProjectLink";

export function AssignmentList({ onEdit, canEdit = true, canDelete = true }) {
    const queryClient = useQueryClient();
    const [searchTerm, setSearchTerm] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState(searchTerm);
    const [statusFilter, setStatusFilter] = useState("ALL");
    const [deleteId, setDeleteId] = useState(null);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(10);

    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearch(searchTerm);
            setPage(1); // Reset page to 1 when search term changes
        }, 500);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    const handleStatusChange = (val) => {
        setStatusFilter(val);
        setPage(1); // Reset page to 1 when status filter changes
    };

    const { data, isLoading: loading } = useQuery({
        queryKey: ["assignments", statusFilter, page, pageSize, debouncedSearch],
        queryFn: async () => {
            const params = new URLSearchParams();
            if (statusFilter !== "ALL") params.append("status", statusFilter);
            params.append("page", page.toString());
            params.append("perPage", pageSize.toString());
            if (debouncedSearch.trim() !== "") params.append("search", debouncedSearch.trim());
            
            const res = await fetch(`/api/assignments?${params.toString()}`);
            if (!res.ok) throw new Error("Failed to fetch assignments");
            return await res.json();
        },
        staleTime: 30 * 1000,
    });

    const assignmentsList = data?.assignments || [];
    const total = data?.total || 0;

    const { mutate: deleteAssignment, isLoading: isDeleting } = useMutation({
        mutationFn: async (id) => {
            const res = await fetch(`/api/assignments/${id}`, { method: "DELETE" });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || "Failed to delete assignment");
            return data;
        },
        onSuccess: () => {
            toast.success("Assignment deleted successfully");
            queryClient.invalidateQueries({ queryKey: ["assignments"] });
        },
        onError: (error) => {
            toast.error(error.message);
        },
        onSettled: () => {
            setDeleteId(null);
        }
    });

    const handleDeleteClick = (id) => {
        setDeleteId(id);
    };

    const handleConfirmDelete = () => {
        if (!deleteId) return;
        deleteAssignment(deleteId);
    };
    const paginated = assignmentsList;
    return (<Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
        <CardHeader>
            <CardTitle>All Assignments</CardTitle>
            <CardDescription>
                A list of all assignments and their status.
            </CardDescription>
        </CardHeader>
        <CardContent>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-4 mb-6">
                <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
                    <Input placeholder="Search by customer, project, or ID..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-9 rounded-lg" />
                </div>
                <Select value={statusFilter} onValueChange={handleStatusChange}>
                    <SelectTrigger className="w-full sm:w-[180px]">
                        <SelectValue placeholder="Filter by status" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="ALL">All Status</SelectItem>
                        <SelectItem value="DRAFT">Draft</SelectItem>
                        <SelectItem value="ACTIVE">Active</SelectItem>
                        <SelectItem value="COMPLETED">Completed</SelectItem>
                    </SelectContent>
                </Select>
            </div>

            {/* ── Mobile card list (< md) ── */}
            <div className="block md:hidden space-y-3">
                {loading ? (
                    <div className="py-12 text-center text-muted-foreground text-sm">Loading...</div>
                ) : paginated.length === 0 ? (
                    <div className="py-12 text-center text-muted-foreground text-sm">No assignments found.</div>
                ) : paginated.map((assignment) => (
                    <div
                        key={assignment.id}
                        className="rounded-lg border border-border bg-card p-4 space-y-3 hover:shadow-xs transition-shadow duration-150"
                    >
                        {/* Header row */}
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                                <div className="font-semibold text-foreground text-sm truncate">
                                    {assignment.customer ? (
                                        <CustomerLink customerId={assignment.customerId} className="hover:underline text-left">
                                            <span title={assignment.customer.companyName}>
                                                {assignment.customer.companyName}
                                            </span>
                                        </CustomerLink>
                                    ) : (
                                        <span className="text-muted-foreground italic text-xs">Internal</span>
                                    )}
                                </div>
                                <div className="text-xs text-muted-foreground mt-0.5 font-mono">
                                    {assignment.assignmentCode || `ASG-${assignment.id}`}
                                </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                                <TimesheetCoverageRing
                                    coveredDays={assignment.timesheetCoverage?.coveredDays ?? 0}
                                    totalDays={assignment.timesheetCoverage?.totalDays ?? 0}
                                />
                                <StatusBadge status={assignment.status} />
                            </div>
                        </div>

                        {/* Details */}
                        <div className="space-y-1 text-xs text-muted-foreground">
                            {assignment.project && (
                                <div>
                                    <span className="text-muted-foreground">Project:</span>{" "}
                                    <ProjectLink projectId={assignment.projectId} className="font-medium text-blue-600 dark:text-blue-400 hover:underline">
                                        {assignment.project.name}
                                    </ProjectLink>
                                </div>
                            )}
                            <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                                <div>
                                    <span className="text-muted-foreground">Period:</span>{" "}
                                    <span className="font-medium text-foreground">
                                        {format(new Date(assignment.startDate), "dd MMM yyyy")} - {format(new Date(assignment.endDate), "dd MMM yyyy")}
                                    </span>
                                </div>
                                <div>
                                    <span className="text-muted-foreground">Billing:</span>{" "}
                                    <Badge variant="outline" className="text-[10px] py-0 px-1">{assignment.billingCycle}</Badge>
                                </div>
                                <div>
                                    <span className="text-muted-foreground">Vehicles:</span>{" "}
                                    <span className="font-semibold text-foreground">{assignment.totalVehicles}</span>
                                </div>
                            </div>
                        </div>

                        {/* Actions row */}
                        <div className="flex items-center justify-end gap-1 pt-1 border-t border-border">
                            <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2.5">
                                <Link href={`/assignments/${assignment.id}`}>
                                    <Eye className="h-3.5 w-3.5 mr-1" /> View
                                </Link>
                            </Button>
                            {canEdit && (
                                <Button variant="ghost" size="sm" className="h-8 text-xs px-2.5" onClick={() => onEdit(assignment)}>
                                    <Pencil className="h-3.5 w-3.5 mr-1" /> Edit
                                </Button>
                            )}
                            {canDelete && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 text-xs px-2.5 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                                    onClick={() => handleDeleteClick(assignment.id)}
                                >
                                    <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete
                                </Button>
                            )}
                        </div>
                    </div>
                ))}
            </div>

            {/* ── Desktop table (≥ md) ── */}
            <div className="hidden md:block rounded-xl border border-border overflow-hidden">
                <Table>
                    <TableHeader className="bg-muted/40 hover:bg-muted/60">
                        <TableRow className="hover:bg-transparent border-border">
                            <TableHead className="h-10">Assignment Code</TableHead>
                            <TableHead className="h-10">Customer</TableHead>
                            <TableHead className="h-10">Project</TableHead>
                            <TableHead className="h-10">Start Date</TableHead>
                            <TableHead className="h-10">End Date</TableHead>
                            <TableHead className="h-10">Billing Cycle</TableHead>
                            <TableHead className="h-10">Total Vehicles</TableHead>
                            <TableHead className="h-10">Status</TableHead>
                            <TableHead className="h-10 text-right">Actions</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {loading ? (<TableRow><TableCell colSpan={9} className="h-24 text-center">Loading...</TableCell></TableRow>) : paginated.length === 0 ? (<TableRow><TableCell colSpan={9} className="h-24 text-center">No assignments found.</TableCell></TableRow>) : (paginated.map((assignment) => (<TableRow key={assignment.id} className="group hover:bg-muted/40 border-border transition-colors">
                            <TableCell>
                                <span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">
                                    {assignment.assignmentCode || "-"}
                                </span>
                            </TableCell>
                            <TableCell className="font-medium">
                                {assignment.customer ? (
                                    <CustomerLink customerId={assignment.customerId}>
                                        <span title={assignment.customer.companyName}>
                                            {truncateString(assignment.customer.companyName, 20)}
                                        </span>
                                    </CustomerLink>
                                ) : (
                                    <span className="text-muted-foreground italic text-xs">Internal</span>
                                )}
                            </TableCell>
                            <TableCell>
                                {assignment.project ? (
                                    <ProjectLink projectId={assignment.projectId}>
                                        <span title={assignment.project.name}>
                                            {truncateString(assignment.project.name, 20)}
                                        </span>
                                    </ProjectLink>
                                ) : (<span className="text-muted-foreground">-</span>)}
                            </TableCell>
                            <TableCell>{format(new Date(assignment.startDate), "dd MMM yyyy")}</TableCell>
                            <TableCell>{format(new Date(assignment.endDate), "dd MMM yyyy")}</TableCell>
                            <TableCell>
                                <Badge variant="outline">{assignment.billingCycle}</Badge>
                            </TableCell>
                            <TableCell className="text-center">{assignment.totalVehicles}</TableCell>
                            <TableCell>
                                <div className="flex items-center gap-1.5">
                                    <TimesheetCoverageRing
                                        coveredDays={assignment.timesheetCoverage?.coveredDays ?? 0}
                                        totalDays={assignment.timesheetCoverage?.totalDays ?? 0}
                                    />
                                    <StatusBadge status={assignment.status} />
                                </div>
                            </TableCell>
                            <TableCell className="text-right">
                                <div className="flex justify-end gap-2">
                                    <Link href={`/assignments/${assignment.id}`}>
                                        <Button variant="ghost" size="icon">
                                            <Eye className="h-4 w-4" />
                                        </Button>
                                    </Link>
                                    {canEdit && (
                                        <Button variant="ghost" size="icon" onClick={() => onEdit(assignment)}>
                                            <Pencil className="h-4 w-4" />
                                        </Button>
                                    )}
                                    {canDelete && (
                                        <Button variant="ghost" size="icon" onClick={() => handleDeleteClick(assignment.id)}>
                                            <Trash2 className="h-4 w-4 text-red-500" />
                                        </Button>
                                    )}
                                </div>
                            </TableCell>
                        </TableRow>)))}
                    </TableBody>
                </Table>
            </div>

            <PaginationControls page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />

            <AlertDialog open={!!deleteId} onOpenChange={(open) => !open && setDeleteId(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This action cannot be undone. This will permanently delete the assignment and its data from the server.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={(e) => {
                            e.preventDefault();
                            handleConfirmDelete();
                        }} className="bg-red-600 hover:bg-red-700" disabled={isDeleting}>
                            {isDeleting ? "Deleting..." : "Delete Permanently"}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </CardContent>
    </Card>);
}
