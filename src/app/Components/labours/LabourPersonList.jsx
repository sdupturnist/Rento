"use client";
import { truncateString } from "@/app/lib/utils";
import { useState } from "react";
import { Edit, Trash2, Search, Filter, Eye, User } from "lucide-react";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, } from "@/app/Components/ui/table";
import { toast } from "sonner";
import { Badge } from "@/app/Components/ui/badge";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { PaginationControls } from "@/app/Components/common/PaginationControls";
import { StatusBadge } from "@/app/Components/common/StatusBadge";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, } from "@/app/Components/ui/alert-dialog";
import Link from "next/link";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useEffect } from "react";

export function LabourPersonList({ currencySymbol = "$" }) {
    const queryClient = useQueryClient();
    const [search, setSearch] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(10);
    const { can, loading: permsLoading } = usePermissions();
    const canView = can("Labours", "View");
    const canEdit = can("Labours", "Edit");
    const canDelete = can("Labours", "Delete");

    useEffect(() => {
        const t = setTimeout(() => { setDebouncedSearch(search); setPage(1); }, 300);
        return () => clearTimeout(t);
    }, [search]);

    const { data: result = { data: [], total: 0 }, isLoading: loading } = useQuery({
        queryKey: ["labours-person-list", page, pageSize, debouncedSearch],
        queryFn: async () => {
            const params = new URLSearchParams({ page, perPage: pageSize, mode: "PERSON" });
            if (debouncedSearch) params.set("search", debouncedSearch);
            const res = await fetch(`/api/labours?${params}`);
            if (!res.ok) throw new Error("Failed to load labourers");
            return res.json();
        },
        enabled: !permsLoading && canView,
        staleTime: 30 * 1000,
        placeholderData: keepPreviousData,
    });
    const labourers = result.data ?? [];
    const total = result.total ?? 0;

    // Mutations
    const [labourToDelete, setLabourToDelete] = useState(null);
    
    const { mutate: deleteLabour } = useMutation({
        mutationFn: async (id) => {
            const res = await fetch(`/api/labours/${id}`, { method: "DELETE" });
            if (!res.ok) {
                const data = await res.json();
                throw new Error(data.message || "Error deleting labourer");
            }
            return res.json();
        },
        onSuccess: (data) => {
            toast.success(data.message);
            queryClient.invalidateQueries({ queryKey: ["labours-person-list"] });
        },
        onError: (error) => {
            toast.error(error.message);
        },
        onSettled: () => {
            setLabourToDelete(null);
        }
    });

    const confirmDelete = () => {
        if (!labourToDelete) return;
        deleteLabour(labourToDelete);
    };
    if (permsLoading) {
        return (<Card className="border-border">
            <CardHeader><CardTitle>Loading permissions...</CardTitle></CardHeader>
        </Card>);
    }
    if (!canView) {
        return <div className="p-6 text-center text-muted-foreground">You do not have permission to view labours.</div>;
    }

    return (<Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
        <CardHeader>
            <CardTitle>All Labourers</CardTitle>
            <CardDescription>
                A list of all registered labourers.
            </CardDescription>
        </CardHeader>
        <CardContent>
            <div className="flex items-center space-x-2 mb-6">
                <div className="relative flex-1">
                    <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                        placeholder="Search labourers..."
                        value={search}
                        onChange={(e) => {
                            setSearch(e.target.value);
                            setPage(1);
                        }}
                        className="pl-9 rounded-lg"
                    />
                </div>
                <Button
                    variant="outline"
                    className="rounded-lg border border-input hover:bg-accent"
                    onClick={() => {
                        setSearch("");
                        setPage(1);
                    }}
                >
                    <Filter className="h-4 w-4" />
                    <span className="hidden sm:inline ml-1.5">Clear</span>
                </Button>
            </div>

            {/* ── Mobile card list (< md) ── */}
            <div className="block md:hidden space-y-3">
                {loading ? (
                    <div className="py-12 text-center text-muted-foreground text-sm">Loading...</div>
                ) : labourers.length === 0 ? (
                    <div className="py-12 text-center text-muted-foreground text-sm">No labourers found.</div>
                ) : labourers.map((op) => (
                    <div
                        key={op.id}
                        className="rounded-lg border border-border bg-card p-4 space-y-3 hover:shadow-xs transition-shadow duration-150"
                    >
                        {/* Header row */}
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                                <span className="font-semibold text-sm">
                                    {op.labourType}
                                </span>
                                <div className="text-xs text-muted-foreground mt-0.5 font-mono">
                                    {op.labourCode || `LAB-${op.id}`}
                                </div>
                            </div>
                            <StatusBadge status={op.status} />
                        </div>

                        {/* Details row */}
                        <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
                            {op.phoneNumber && (
                                <span className="bg-muted px-2 py-0.5 rounded">
                                    {op.phoneCountryCode ? (op.phoneCountryCode.startsWith('+') ? '' : '+') + op.phoneCountryCode + ' ' : ''}{op.phoneNumber}
                                </span>
                            )}
                            {op.nationality?.name && (
                                <span className="bg-muted px-2 py-0.5 rounded" title={op.nationality.name}>
                                    {truncateString(op.nationality.name, 15)}
                                </span>
                            )}
                            <span className="font-medium text-foreground">
                                <CurrencySymbol symbol={currencySymbol} /> {Number(op.hourlyRate).toFixed(2)}/hr
                            </span>
                        </div>

                        {/* Actions row */}
                        <div className="flex items-center justify-end gap-1 pt-1 border-t border-border">
                            {canView && (
                                <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2.5">
                                    <Link href={`/labours/${op.id}`}>
                                        <Eye className="h-3.5 w-3.5 mr-1" /> View
                                    </Link>
                                </Button>
                            )}
                            {canEdit && (
                                <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2.5">
                                    <Link href={`/labours/${op.id}/edit`}>
                                        <Edit className="h-3.5 w-3.5 mr-1" /> Edit
                                    </Link>
                                </Button>
                            )}
                            {canDelete && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 text-xs px-2.5 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                                    onClick={() => setLabourToDelete(op.id)}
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
                            <TableHead className="h-10">Code</TableHead>
                            <TableHead className="h-10">Full Name</TableHead>
                            <TableHead className="h-10">Phone</TableHead>
                            <TableHead className="h-10">Nationality</TableHead>
                            <TableHead className="h-10">Hourly Rate</TableHead>
                            <TableHead className="h-10">Status</TableHead>
                            <TableHead className="h-10 text-right">Actions</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {loading ? (<TableRow><TableCell colSpan={7} className="text-center py-4">Loading...</TableCell></TableRow>) : labourers.length === 0 ? (<TableRow><TableCell colSpan={7} className="text-center py-4 text-muted-foreground">No labourers found.</TableCell></TableRow>) : (labourers.map((op) => (<TableRow key={op.id} className="group hover:bg-muted/40 border-border transition-colors">
                            <TableCell className="font-medium text-xs text-muted-foreground">{op.labourCode}</TableCell>
                            <TableCell className="font-medium">
                                <span title={op.labourType}>
                                    {truncateString(op.labourType, 20)}
                                </span>
                            </TableCell>
                            <TableCell>{op.phoneNumber ? `${op.phoneCountryCode ? (op.phoneCountryCode.startsWith('+') ? '' : '+') + op.phoneCountryCode + ' ' : ''}${op.phoneNumber}` : "-"}</TableCell>
                            <TableCell title={op.nationality?.name}>{truncateString(op.nationality?.name, 20) || "N/A"}</TableCell>
                            <TableCell><CurrencySymbol symbol={currencySymbol} /> {Number(op.hourlyRate).toFixed(2)}</TableCell>
                            <TableCell>
                                <StatusBadge status={op.status} />
                            </TableCell>
                            <TableCell className="text-right">
                                <div className="flex justify-end gap-2">
                                    {canView && (<Button variant="ghost" size="icon" asChild>
                                        <Link href={`/labours/${op.id}`}>
                                            <Eye className="h-4 w-4" />
                                        </Link>
                                    </Button>)}
                                    {canEdit && (<Button variant="ghost" size="icon" asChild>
                                        <Link href={`/labours/${op.id}/edit`}>
                                            <Edit className="h-4 w-4" />
                                        </Link>
                                    </Button>)}
                                    {canDelete && (<Button variant="ghost" size="icon" onClick={() => setLabourToDelete(op.id)}>
                                        <Trash2 className="h-4 w-4 text-red-500" />
                                    </Button>)}
                                </div>
                            </TableCell>
                        </TableRow>)))}
                    </TableBody>
                </Table>
            </div>
            <PaginationControls page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </CardContent>
        <AlertDialog open={!!labourToDelete} onOpenChange={(open) => !open && setLabourToDelete(null)}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                    <AlertDialogDescription>
                        This action cannot be undone. This will permanently delete the labourer and related data.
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
    </Card>);
}
