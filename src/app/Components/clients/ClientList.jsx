"use client";
import { truncateString } from "@/app/lib/utils";
import { useState, useEffect } from "react";
import Link from "next/link";
import { Eye, Edit, Trash2, Search, Filter } from "lucide-react";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, } from "@/app/Components/ui/table";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, } from "@/app/Components/ui/alert-dialog";
import { toast } from "sonner";
import { Badge } from "@/app/Components/ui/badge";
import { StatusBadge } from "@/app/Components/common/StatusBadge";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { PaginationControls } from "@/app/Components/common/PaginationControls";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";

export function ClientList({ onEdit }) {
    const queryClient = useQueryClient();
    const [search, setSearch] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const [clientToDelete, setClientToDelete] = useState(null);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(10);
    const { can, loading: permsLoading } = usePermissions();
    const canView = can("Customers", "View");
    const canEdit = can("Customers", "Edit");
    const canDelete = can("Customers", "Delete");

    useEffect(() => {
        const t = setTimeout(() => { setDebouncedSearch(search); setPage(1); }, 300);
        return () => clearTimeout(t);
    }, [search]);

    const { data: result = { data: [], total: 0 }, isLoading: loading } = useQuery({
        queryKey: ["clients-list", page, pageSize, debouncedSearch],
        queryFn: async () => {
            const params = new URLSearchParams({ page, perPage: pageSize });
            if (debouncedSearch) params.set("search", debouncedSearch);
            const res = await fetch(`/api/clients?${params}`);
            const data = await res.json();
            if (!res.ok) throw new Error(data?.message || "Failed to load customers");
            return data;
        },
        enabled: !permsLoading && canView,
        staleTime: 30 * 1000,
        placeholderData: keepPreviousData,
    });
    const clients = result.data || [];
    const total = result.total || 0;

    const { mutate: deleteClient } = useMutation({
        mutationFn: async (id) => {
            const res = await fetch(`/api/clients/${id}`, { method: "DELETE" });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || "Failed to delete customer");
            return data;
        },
        onSuccess: (data) => {
            toast.success(data.message || "Customer deleted successfully");
            queryClient.invalidateQueries({ queryKey: ["clients-list"] });
        },
        onError: (error) => {
            toast.error(error.message);
        },
        onSettled: () => {
            setClientToDelete(null);
        }
    });

    const confirmDelete = () => {
        if (!clientToDelete) return;
        deleteClient(clientToDelete);
    };
    if (permsLoading) {
        return (<Card className="border-border">
                <CardHeader><CardTitle>Loading permissions...</CardTitle></CardHeader>
            </Card>);
    }
    if (!canView) {
        return <div className="p-6 text-center text-muted-foreground">You do not have permission to view customers.</div>;
    }

    return (<>
            <Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
                <CardHeader>
                    <CardTitle>All Customers</CardTitle>
                    <CardDescription>
                        A list of all registered customers in your system.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <div className="flex items-center space-x-2 mb-6">
                        <div className="relative flex-1">
                            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"/>
                            <Input
                                placeholder="Search customers..."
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
                            <Filter className="h-4 w-4"/>
                            <span className="hidden sm:inline ml-1.5">Clear</span>
                        </Button>
                    </div>

                    {/* ── Mobile card list (< md) ── */}
                    <div className="block md:hidden space-y-3">
                        {loading ? (
                            <div className="py-12 text-center text-muted-foreground text-sm">Loading...</div>
                        ) : clients.length === 0 ? (
                            <div className="py-12 text-center text-muted-foreground text-sm">No customers found.</div>
                        ) : clients.map((client) => (
                            <div
                                key={client.id}
                                className="rounded-lg border border-border bg-card p-4 space-y-3 hover:shadow-xs transition-shadow duration-150"
                            >
                                {/* Header row */}
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <span className="font-semibold text-sm">
                                            {client.companyName}
                                        </span>
                                        <div className="text-xs text-muted-foreground mt-0.5 font-mono">
                                            {client.customerCode || `CUST-${client.id}`}
                                        </div>
                                    </div>
                                    <StatusBadge status={client.status} />
                                </div>

                                {/* Contact & details block */}
                                <div className="space-y-1.5 text-xs text-muted-foreground">
                                    {client.email && (
                                        <div className="truncate">
                                            <span className="text-muted-foreground">Email:</span> {client.email}
                                        </div>
                                    )}
                                    {client.phone && (
                                        <div>
                                            <span className="text-muted-foreground">Phone:</span> {client.phoneCountryCode ? (client.phoneCountryCode.startsWith('+') ? '' : '+') + client.phoneCountryCode + ' ' : ''}{client.phone}
                                        </div>
                                    )}
                                    <div className="flex items-center gap-4 flex-wrap pt-1">
                                        <div>
                                            <span className="text-muted-foreground">Primary Contact:</span> <span className="font-medium text-foreground">{client.contacts?.length > 0 ? client.contacts[0].name : "None"}</span>
                                        </div>
                                        <div>
                                            <span className="text-muted-foreground">Projects:</span> <Badge variant="secondary" className="h-5 px-1.5 text-[11px]">{client._count?.projects ?? 0}</Badge>
                                        </div>
                                    </div>
                                </div>

                                {/* Actions row */}
                                <div className="flex items-center justify-end gap-1 pt-1 border-t border-border">
                                    {canView && (
                                        <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2.5">
                                            <Link href={`/customers/${client.id}`}>
                                                <Eye className="h-3.5 w-3.5 mr-1" /> View
                                            </Link>
                                        </Button>
                                    )}
                                    {canEdit && (
                                        <Button variant="ghost" size="sm" className="h-8 text-xs px-2.5" onClick={() => onEdit(client)}>
                                            <Edit className="h-3.5 w-3.5 mr-1" /> Edit
                                        </Button>
                                    )}
                                    {canDelete && (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className="h-8 text-xs px-2.5 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                                            onClick={() => setClientToDelete(client.id)}
                                        >
                                            <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete
                                        </Button>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* ── Desktop table (≥ md) ── */}
                    <div className="hidden md:block rounded-2xl border border-border overflow-hidden">
                        <Table>
                            <TableHeader className="bg-muted/40 hover:bg-muted/60">
                                <TableRow className="hover:bg-transparent border-border">
                                    <TableHead className="h-10">Customer Code</TableHead>
                                    <TableHead className="h-10">Company Name</TableHead>
                                    <TableHead className="h-10">Email</TableHead>
                                    <TableHead className="h-10">Phone</TableHead>
                                    <TableHead className="h-10">Contacts</TableHead>
                                    <TableHead className="h-10">Projects</TableHead>
                                    <TableHead className="h-10">Status</TableHead>
                                    <TableHead className="h-10 text-right">Actions</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (<TableRow>
                                        <TableCell colSpan={8} className="h-24 text-center">
                                            Loading...
                                        </TableCell>
                                    </TableRow>) : clients.length === 0 ? (<TableRow>
                                        <TableCell colSpan={8} className="h-24 text-center">
                                            No customers found.
                                        </TableCell>
                                    </TableRow>) : (clients.map((client) => (<TableRow key={client.id} className="group hover:bg-muted/40 border-border transition-colors">
                                            <TableCell className="font-medium text-xs text-muted-foreground">{client.customerCode}</TableCell>
                                            <TableCell className="font-medium">
                                                <span title={client.companyName}>
                                                    {truncateString(client.companyName, 20)}
                                                </span>
                                            </TableCell>
                                            <TableCell title={client.email}>{truncateString(client.email, 20) || "-"}</TableCell>
                                            <TableCell>{client.phone ? `${client.phoneCountryCode ? (client.phoneCountryCode.startsWith('+') ? '' : '+') + client.phoneCountryCode + ' ' : ''}${client.phone}` : "-"}</TableCell>
                                            <TableCell className="text-xs text-muted-foreground">
                                                {client.contacts.length > 0 ? client.contacts[0].name : "No contacts"}
                                                {client.contacts.length > 1 && ` +${client.contacts.length - 1} more`}
                                            </TableCell>
                                            <TableCell>
                                                <Badge variant="secondary">{client._count.projects}</Badge>
                                            </TableCell>
                                            <TableCell>
                                                <StatusBadge status={client.status} />
                                            </TableCell>
                                            <TableCell className="text-right">
                                                <div className="flex justify-end gap-2">
                                                    {canView && (<Link href={`/customers/${client.id}`}>
                                                            <Button variant="ghost" size="icon">
                                                                <Eye className="h-4 w-4"/>
                                                            </Button>
                                                        </Link>)}
                                                    {canEdit && (<Button variant="ghost" size="icon" onClick={() => onEdit(client)}>
                                                            <Edit className="h-4 w-4"/>
                                                        </Button>)}
                                                    {canDelete && (<Button variant="ghost" size="icon" onClick={() => setClientToDelete(client.id)}>
                                                            <Trash2 className="h-4 w-4 text-red-500"/>
                                                        </Button>)}
                                                </div>
                                            </TableCell>
                                        </TableRow>)))}
                            </TableBody>
                        </Table>
                    </div>
                    <PaginationControls page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize}/>
                </CardContent>
            </Card>

            <AlertDialog open={!!clientToDelete} onOpenChange={(open) => !open && setClientToDelete(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This action cannot be undone. This will permanently delete the customer and their data from the server.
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
        </>);
}
