"use client";
import { truncateString } from "@/app/lib/utils";
import { useState, useEffect } from "react";
import Link from "next/link";
import { Edit, Trash2, Search, Eye, MapPin } from "lucide-react";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, } from "@/app/Components/ui/table";
import { toast } from "sonner";
import { Badge } from "@/app/Components/ui/badge";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, } from "@/app/Components/ui/alert-dialog";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { PaginationControls } from "@/app/Components/common/PaginationControls";
import { StatusBadge } from "@/app/Components/common/StatusBadge";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";

export function ProjectList({ onEdit }) {
    const queryClient = useQueryClient();
    const [search, setSearch] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const [deleteId, setDeleteId] = useState(null);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(10);
    const { can, loading: permsLoading } = usePermissions();
    const canView = can("Projects", "View");
    const canEdit = can("Projects", "Edit");
    const canDelete = can("Projects", "Delete");

    useEffect(() => {
        const t = setTimeout(() => { setDebouncedSearch(search); setPage(1); }, 300);
        return () => clearTimeout(t);
    }, [search]);

    const { data: result = { data: [], total: 0 }, isLoading: loading } = useQuery({
        queryKey: ["projects-list", page, pageSize, debouncedSearch],
        queryFn: async () => {
            const params = new URLSearchParams({ page, perPage: pageSize });
            if (debouncedSearch) params.set("search", debouncedSearch);
            const res = await fetch(`/api/projects?${params}`);
            const data = await res.json();
            if (!res.ok) throw new Error(data?.message || "Failed to load projects");
            return data;
        },
        enabled: !permsLoading && canView,
        staleTime: 30 * 1000,
        placeholderData: keepPreviousData,
    });
    const projects = result.data || [];
    const total = result.total || 0;

    const { mutate: deleteProject, isLoading: isDeleting } = useMutation({
        mutationFn: async (id) => {
            const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || "Error deleting project");
            return data;
        },
        onSuccess: (data) => {
            toast.success(data.message);
            queryClient.invalidateQueries({ queryKey: ["projects-list"] });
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
        deleteProject(deleteId);
    };
    if (permsLoading) {
        return (<Card className="border-border">
                <CardHeader><CardTitle>Loading permissions...</CardTitle></CardHeader>
            </Card>);
    }
    if (!canView) {
        return <div className="p-6 text-center text-muted-foreground">You do not have permission to view projects.</div>;
    }
    return (<Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
            <CardHeader>
                <CardTitle>All Projects</CardTitle>
                <CardDescription>
                    A list of all projects and their status.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <div className="flex items-center space-x-2 mb-6">
                    <div className="relative flex-1">
                        <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"/>
                        <Input placeholder="Search projects..." className="pl-9 rounded-lg" value={search} onChange={(e) => setSearch(e.target.value)}/>
                    </div>
                </div>

                {/* ── Mobile card list (< md) ── */}
                <div className="block md:hidden space-y-3">
                    {loading ? (
                        <div className="py-12 text-center text-muted-foreground text-sm">Loading...</div>
                    ) : projects.length === 0 ? (
                        <div className="py-12 text-center text-muted-foreground text-sm">No projects found.</div>
                    ) : projects.map((proj) => (
                        <div
                            key={proj.id}
                            className="rounded-lg border border-border bg-card p-4 space-y-3 hover:shadow-xs transition-shadow duration-150"
                        >
                            {/* Header row */}
                            <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <span className="font-semibold text-sm">
                                        {proj.name}
                                    </span>
                                    <div className="text-xs text-muted-foreground mt-0.5 font-mono">
                                        {proj.projectCode || `PROJ-${proj.id}`}
                                    </div>
                                </div>
                                <StatusBadge status={proj.status} />
                            </div>

                            {/* Details row */}
                            <div className="space-y-1 text-xs text-muted-foreground">
                                <div>
                                    <span className="text-muted-foreground">Customer:</span> <span className="font-medium text-foreground">{proj.customer?.companyName || "Unknown"}</span>
                                </div>
                                {proj.location && (
                                    <div className="flex items-center gap-1">
                                        <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                                        <span>{proj.location}</span>
                                    </div>
                                )}
                                <div className="pt-1">
                                    <span className="text-muted-foreground">Billing:</span> <Badge variant="outline" className="text-[10px] py-0 px-1">{proj.billingCycle}</Badge>
                                </div>
                            </div>

                            {/* Actions row */}
                            <div className="flex items-center justify-end gap-1 pt-1 border-t border-border">
                                {canView && (
                                    <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2.5">
                                        <Link href={`/projects/${proj.id}`}>
                                            <Eye className="h-3.5 w-3.5 mr-1" /> View
                                        </Link>
                                    </Button>
                                )}
                                {canEdit && (
                                    <Button variant="ghost" size="sm" className="h-8 text-xs px-2.5" onClick={() => onEdit(proj)}>
                                        <Edit className="h-3.5 w-3.5 mr-1" /> Edit
                                    </Button>
                                )}
                                {canDelete && (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-8 text-xs px-2.5 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                                        onClick={() => handleDeleteClick(proj.id)}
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
                                <TableHead className="h-10">Project Code</TableHead>
                                <TableHead className="h-10">Project Name</TableHead>
                                <TableHead className="h-10">Customer</TableHead>
                                <TableHead className="h-10">Location</TableHead>
                                <TableHead className="h-10">Billing Cycle</TableHead>
                                <TableHead className="h-10">Status</TableHead>
                                <TableHead className="h-10 text-right">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {loading ? (<TableRow><TableCell colSpan={7} className="h-24 text-center">Loading...</TableCell></TableRow>) : projects.length === 0 ? (<TableRow><TableCell colSpan={7} className="h-24 text-center">No projects found.</TableCell></TableRow>) : (projects.map((proj) => (<TableRow key={proj.id} className="group hover:bg-muted/40 border-border transition-colors">
                                        <TableCell>
                                            <span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">
                                                {proj.projectCode || "-"}
                                            </span>
                                        </TableCell>
                                        <TableCell className="font-medium">
                                            <span title={proj.name}>
                                                {truncateString(proj.name, 20)}
                                            </span>
                                        </TableCell>
                                        <TableCell title={proj.customer?.companyName}>{truncateString(proj.customer?.companyName, 20) || "Unknown"}</TableCell>
                                        <TableCell title={proj.location}>{truncateString(proj.location, 20) || "-"}</TableCell>
                                        <TableCell>
                                            <Badge variant="outline">{proj.billingCycle}</Badge>
                                        </TableCell>
                                        <TableCell>
                                            <StatusBadge status={proj.status} />
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end gap-2">
                                                {canView && (<Link href={`/projects/${proj.id}`}>
                                                        <Button variant="ghost" size="icon">
                                                            <Eye className="h-4 w-4"/>
                                                        </Button>
                                                    </Link>)}
                                                {canEdit && (<Button variant="ghost" size="icon" onClick={() => onEdit(proj)}>
                                                        <Edit className="h-4 w-4"/>
                                                    </Button>)}
                                                {canDelete && (<Button variant="ghost" size="icon" onClick={() => handleDeleteClick(proj.id)}>
                                                        <Trash2 className="h-4 w-4 text-red-500"/>
                                                    </Button>)}
                                            </div>
                                        </TableCell>
                                    </TableRow>)))}
                        </TableBody>
                    </Table>
                </div>

                <PaginationControls page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize}/>

                <AlertDialog open={!!deleteId} onOpenChange={(open) => !open && setDeleteId(null)}>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                            <AlertDialogDescription>
                                This action cannot be undone. This will permanently delete the project and its data from the server.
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
