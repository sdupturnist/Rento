"use client";
import { truncateString, formatLabel } from "@/app/lib/utils";
import { useState } from "react";
import { format } from "date-fns";
import { Edit, Trash2, Eye, Search, Filter, Truck } from "lucide-react";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { toast } from "sonner";
import { Badge } from "@/app/Components/ui/badge";
import Link from "next/link";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/app/Components/ui/alert-dialog";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { PaginationControls } from "@/app/Components/common/PaginationControls";
import { StatusBadge } from "@/app/Components/common/StatusBadge";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useEffect } from "react";

export function VehicleList({ onEdit }) {
    const [search, setSearch] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(10);
    const queryClient = useQueryClient();
    const { can, loading: permsLoading } = usePermissions();
    const canView = can("Vehicles", "View");
    const canEdit = can("Vehicles", "Edit");
    const canDelete = can("Vehicles", "Delete");

    useEffect(() => {
        const t = setTimeout(() => { setDebouncedSearch(search); setPage(1); }, 300);
        return () => clearTimeout(t);
    }, [search]);

    const { data: result = { data: [], total: 0 }, isLoading: loading } = useQuery({
        queryKey: ["vehicles-list", page, pageSize, debouncedSearch],
        queryFn: async () => {
            const params = new URLSearchParams({ page, perPage: pageSize });
            if (debouncedSearch) params.set("search", debouncedSearch);
            const res = await fetch(`/api/vehicles?${params}`);
            if (!res.ok) throw new Error("Failed to fetch");
            return res.json();
        },
        enabled: !permsLoading && canView,
        staleTime: 30 * 1000,
        placeholderData: keepPreviousData,
    });
    const vehicles = result.data ?? [];
    const total = result.total ?? 0;
    const [vehicleToDelete, setVehicleToDelete] = useState(null);

    const confirmDelete = async () => {
        if (!vehicleToDelete) return;
        try {
            const res = await fetch(`/api/vehicles/${vehicleToDelete}`, { method: "DELETE" });
            const data = await res.json();
            if (res.ok) {
                toast.success(data.message);
                queryClient.invalidateQueries({ queryKey: ["vehicles-list"] });
            } else {
                toast.error(data.message);
            }
        } catch (error) {
            toast.error("Error deleting vehicle");
        } finally {
            setVehicleToDelete(null);
        }
    };

    if (permsLoading) {
        return (
            <Card className="border-slate-200/60 dark:border-slate-800/60">
                <CardHeader><CardTitle>Loading permissions...</CardTitle></CardHeader>
            </Card>
        );
    }
    if (!canView) {
        return <div className="p-6 text-center text-muted-foreground">You do not have permission to view vehicles.</div>;
    }

    return (
        <Card className="border-slate-200/60 dark:border-slate-800/60 bg-white/50 dark:bg-slate-900/50 backdrop-blur-sm shadow-sm rounded-2xl overflow-hidden">
            <CardHeader>
                <CardTitle>All Vehicles</CardTitle>
                <CardDescription>A list of all registered vehicles in your fleet.</CardDescription>
            </CardHeader>
            <CardContent>
                {/* Search bar */}
                <div className="flex items-center space-x-2 mb-6">
                    <div className="relative flex-1">
                        <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input
                            placeholder="Search vehicles..."
                            value={search}
                            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                            className="pl-9 bg-white/50 dark:bg-slate-900/50 border-slate-200/50 dark:border-slate-800/50 focus:bg-white dark:focus:bg-slate-900 rounded-xl transition-all"
                        />
                    </div>
                    <Button
                        variant="outline"
                        className="rounded-xl bg-white/50 dark:bg-slate-900/50 border-slate-200/50 dark:border-slate-800/50 hover:bg-white dark:hover:bg-slate-800"
                        onClick={() => { setSearch(""); setPage(1); }}
                    >
                        <Filter className="h-4 w-4" />
                        <span className="hidden sm:inline ml-1.5">Clear</span>
                    </Button>
                </div>

                {/* ── Mobile card list (< md) ── */}
                <div className="block md:hidden space-y-3">
                    {loading ? (
                        <div className="py-12 text-center text-muted-foreground text-sm">Loading...</div>
                    ) : vehicles.length === 0 ? (
                        <div className="py-12 text-center text-muted-foreground text-sm">No vehicles found.</div>
                    ) : vehicles.map((vehicle) => (
                        <div
                            key={vehicle.id}
                            className="rounded-xl border border-slate-200/60 dark:border-slate-800/60 bg-white/70 dark:bg-slate-900/70 p-4 space-y-3 hover:shadow-sm transition-shadow"
                        >
                            {/* Header row */}
                            <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <Link href={`/vehicles/${vehicle.id}`} className="font-semibold text-primary hover:underline text-sm">
                                        {vehicle.vehicleCode || `VEH-${vehicle.id}`}
                                    </Link>
                                    <div className="text-xs text-muted-foreground mt-0.5">
                                        {vehicle.brand?.name || "No Brand"}{vehicle.model?.name ? ` ${vehicle.model.name}` : ""} · {vehicle.regNo || "No Reg"}
                                    </div>
                                </div>
                                <StatusBadge status={vehicle.status} />
                            </div>

                            {/* Details row */}
                            <div className="flex items-center gap-2 flex-wrap">
                                {vehicle.vehicleType?.name && (
                                    <span className="inline-flex items-center gap-1 text-xs bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 px-2 py-0.5 rounded-md">
                                        <Truck className="h-3 w-3" />
                                        {vehicle.vehicleType.name}
                                    </span>
                                )}
                                <Badge variant={vehicle.ownership === "OWN" ? "default" : "secondary"} className="text-xs">
                                    {formatLabel(vehicle.ownership)}
                                </Badge>
                                {vehicle.registrationExpiry && (
                                    <span className="text-xs text-muted-foreground">
                                        Exp: {format(new Date(vehicle.registrationExpiry), "dd/MM/yyyy")}
                                    </span>
                                )}
                            </div>

                            {/* Actions row */}
                            <div className="flex items-center justify-end gap-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                                {canView && (
                                    <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2.5">
                                        <Link href={`/vehicles/${vehicle.id}`}>
                                            <Eye className="h-3.5 w-3.5 mr-1" /> View
                                        </Link>
                                    </Button>
                                )}
                                {canEdit && (
                                    <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2.5">
                                        <Link href={`/vehicles/${vehicle.id}/edit`}>
                                            <Edit className="h-3.5 w-3.5 mr-1" /> Edit
                                        </Link>
                                    </Button>
                                )}
                                {canDelete && (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-8 text-xs px-2.5 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                                        onClick={() => setVehicleToDelete(vehicle.id)}
                                    >
                                        <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete
                                    </Button>
                                )}
                            </div>
                        </div>
                    ))}
                </div>

                {/* ── Desktop table (≥ md) ── */}
                <div className="hidden md:block rounded-2xl border border-slate-200/60 dark:border-slate-800/60 overflow-hidden">
                    <Table>
                        <TableHeader className="bg-slate-50/50 dark:bg-slate-900/50 hover:bg-slate-50/70 dark:hover:bg-slate-900/70">
                            <TableRow className="hover:bg-transparent border-slate-200/60 dark:border-slate-800/60">
                                <TableHead className="h-10">ID</TableHead>
                                <TableHead className="h-10">Type</TableHead>
                                <TableHead className="h-10">Expiry Date</TableHead>
                                <TableHead className="h-10">Ownership</TableHead>
                                <TableHead className="h-10">Status</TableHead>
                                <TableHead className="h-10 text-right">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {loading ? (
                                <TableRow><TableCell colSpan={6} className="h-24 text-center">Loading...</TableCell></TableRow>
                            ) : vehicles.length === 0 ? (
                                <TableRow><TableCell colSpan={6} className="h-24 text-center">No vehicles found.</TableCell></TableRow>
                            ) : vehicles.map((vehicle) => (
                                <TableRow key={vehicle.id} className="group hover:bg-slate-50/50 dark:hover:bg-slate-800/50 border-slate-200/60 dark:border-slate-800/60 transition-colors">
                                    <TableCell className="font-medium">
                                        <div className="flex flex-col">
                                            <Link href={`/vehicles/${vehicle.id}`} className="hover:underline text-primary font-semibold">
                                                {vehicle.vehicleCode || `VEH-${vehicle.id}`}
                                            </Link>
                                            <span className="text-xs text-muted-foreground mt-0.5">
                                                {vehicle.brand?.name || "No Brand"}{vehicle.model?.name ? ` ${vehicle.model.name}` : ""} · {vehicle.regNo || "No Reg"}
                                            </span>
                                        </div>
                                    </TableCell>
                                    <TableCell title={vehicle.vehicleType?.name}>{truncateString(vehicle.vehicleType?.name, 20) || "-"}</TableCell>
                                    <TableCell>
                                        {vehicle.registrationExpiry
                                            ? format(new Date(vehicle.registrationExpiry), "dd/MM/yyyy")
                                            : "-"}
                                    </TableCell>
                                    <TableCell>
                                        <Badge variant={vehicle.ownership === "OWN" ? "default" : "secondary"}>
                                            {formatLabel(vehicle.ownership)}
                                        </Badge>
                                    </TableCell>
                                    <TableCell>
                                        <StatusBadge status={vehicle.status} />
                                    </TableCell>
                                    <TableCell className="text-right">
                                        <div className="flex justify-end gap-2">
                                            {canView && (
                                                <Link href={`/vehicles/${vehicle.id}`}>
                                                    <Button variant="ghost" size="icon"><Eye className="h-4 w-4" /></Button>
                                                </Link>
                                            )}
                                            {canEdit && (
                                                <Button variant="ghost" size="icon" asChild>
                                                    <Link href={`/vehicles/${vehicle.id}/edit`}><Edit className="h-4 w-4" /></Link>
                                                </Button>
                                            )}
                                            {canDelete && (
                                                <Button variant="ghost" size="icon" onClick={() => setVehicleToDelete(vehicle.id)}>
                                                    <Trash2 className="h-4 w-4 text-red-500" />
                                                </Button>
                                            )}
                                        </div>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </div>

                <PaginationControls page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </CardContent>

            <AlertDialog open={!!vehicleToDelete} onOpenChange={(open) => !open && setVehicleToDelete(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This action cannot be undone. This will permanently delete the vehicle and its data from the server.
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
