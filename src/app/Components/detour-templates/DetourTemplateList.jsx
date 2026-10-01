"use client";
import { Fragment, useState, useEffect } from "react";
import { ImportExportButtons } from "@/app/Components/common/ImportExportButtons";
import { Edit, Trash2, Search, Filter, Plus, ChevronDown, ChevronRight, Eye } from "lucide-react";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { Badge } from "@/app/Components/ui/badge";
import { StatusBadge } from "@/app/Components/common/StatusBadge";
import { toast } from "sonner";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { PaginationControls } from "@/app/Components/common/PaginationControls";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/app/Components/ui/alert-dialog";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";

export function DetourTemplateList({ currencySymbol = "AED" }) {
    const queryClient = useQueryClient();
    const [search, setSearch] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(10);
    const [templateToDelete, setTemplateToDelete] = useState(null);
    const [expandedRow, setExpandedRow] = useState(null);

    const { can, loading: permsLoading } = usePermissions();
    const canView = can("Detour Services", "View");
    const canAdd = can("Detour Services", "Add");
    const canEdit = can("Detour Services", "Edit");
    const canDelete = can("Detour Services", "Delete");

    useEffect(() => {
        const t = setTimeout(() => { setDebouncedSearch(search); setPage(1); }, 300);
        return () => clearTimeout(t);
    }, [search]);

    const { data: result = { data: [], total: 0 }, isLoading } = useQuery({
        queryKey: ["detour-templates-list", page, pageSize, debouncedSearch],
        queryFn: async () => {
            const params = new URLSearchParams({ page, perPage: pageSize });
            if (debouncedSearch) params.set("search", debouncedSearch);
            const res = await fetch(`/api/detour-templates?${params}`, { cache: "no-store" });
            if (!res.ok) throw new Error("Failed to load detour templates");
            return res.json();
        },
        enabled: !permsLoading && canView,
        staleTime: 0,
        refetchOnMount: "always",
        placeholderData: keepPreviousData,
    });
    const paginated = result.data || [];
    // Labour count column only appears once a template actually uses person-mode labour slots.
    const showLabourCol = paginated.some((t) => Number(t.labourCount) > 0);
    const total = result.total || 0;

    const { mutate: deleteTemplate } = useMutation({
        mutationFn: async (id) => {
            const res = await fetch(`/api/detour-templates/${id}`, { method: "DELETE" });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || "Error deleting template");
            return data;
        },
        onSuccess: (data) => {
            toast.success(data.message);
            queryClient.invalidateQueries({ queryKey: ["detour-templates-list"] });
        },
        onError: (error) => toast.error(error.message),
        onSettled: () => setTemplateToDelete(null),
    });

    if (permsLoading) {
        return <Card className="border-border"><CardHeader><CardTitle>Loading...</CardTitle></CardHeader></Card>;
    }
    if (!canView) {
        return <div className="p-6 text-center text-muted-foreground">You do not have permission to view detour templates.</div>;
    }


    return (
        <>
            <div className="flex justify-end gap-2 mb-4">
                <ImportExportButtons entity="detour-services" module="Detour Services" createAction="Add" label="Detour Services" />
                {canAdd && (
                    <Button asChild>
                        <Link href="/detour-services/new"><Plus className="mr-2 h-4 w-4" /> Add Template</Link>
                    </Button>
                )}
            </div>

            <Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
                <CardHeader>
                    <CardTitle>Detour Service Templates</CardTitle>
                    <CardDescription>Template definitions for detour service deployments. Not linked to specific vehicle types.</CardDescription>
                </CardHeader>
                <CardContent>
                    <div className="flex items-center gap-2 mb-6">
                        <div className="relative flex-1">
                            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                            <Input
                                placeholder="Search templates..."
                                value={search}
                                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                                className="pl-9 rounded-lg"
                            />
                        </div>
                        <Button variant="outline" className="rounded-xl" onClick={() => { setSearch(""); setPage(1); }}>
                            <Filter className="h-4 w-4 mr-1" /> Clear
                        </Button>
                    </div>

                    {/* ── Mobile card list (< md) ── */}
                    <div className="block md:hidden space-y-3">
                        {isLoading ? (
                            <div className="py-12 text-center text-muted-foreground text-sm">Loading...</div>
                        ) : paginated.length === 0 ? (
                            <div className="py-12 text-center text-muted-foreground text-sm">No templates found.</div>
                        ) : paginated.map((t) => {
                            const isExpanded = expandedRow === t.id;
                            return (
                                <div
                                    key={t.id}
                                    className="rounded-lg border border-border bg-card p-4 space-y-3 hover:shadow-xs transition-shadow duration-150"
                                >
                                    {/* Header row */}
                                    <div className="flex items-start justify-between gap-2">
                                        <button
                                            type="button"
                                            className="min-w-0 text-left appearance-none bg-transparent border-0 p-0 m-0 cursor-pointer"
                                            onClick={() => setExpandedRow(isExpanded ? null : t.id)}
                                        >
                                            <div className="font-semibold text-foreground text-sm flex items-center gap-1.5 cursor-pointer">
                                                {t.requirements?.length > 0 && (
                                                    isExpanded ? <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" /> : <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                                                )}
                                                {t.name}
                                            </div>
                                            <div className="text-xs text-muted-foreground mt-0.5 font-mono pl-5">
                                                {t.templateCode || `TMPL-${t.id}`}
                                            </div>
                                        </button>
                                        <StatusBadge status={t.status} />
                                    </div>

                                    {/* Config details */}
                                    <div className="grid grid-cols-2 gap-2 text-xs bg-muted/40 p-2.5 rounded-lg">
                                        <div>
                                            <span className="text-muted-foreground">Vehicles:</span> <span className="font-medium text-foreground">{t.vehicleCount}</span>
                                        </div>
                                        <div>
                                            <span className="text-muted-foreground">Operators:</span> <span className="font-medium text-foreground">{t.operatorCount}</span>
                                        </div>
                                        {Number(t.labourCount) > 0 && (
                                            <div>
                                                <span className="text-muted-foreground">Labourers:</span> <span className="font-medium text-foreground">{t.labourCount}</span>
                                            </div>
                                        )}
                                        <div className="col-span-2 pt-1 border-t border-border flex items-center justify-between">
                                            <span>Bundle Billing:</span>
                                            {t.bundleCostEnabled ? (
                                                <Badge size="xs" className="bg-blue-600 hover:bg-blue-700 h-5">
                                                    Enabled (<CurrencySymbol symbol={currencySymbol} /> {Number(t.bundleCostPerDay).toFixed(2)})
                                                </Badge>
                                            ) : (
                                                <Badge size="xs" variant="secondary" className="h-5">Disabled</Badge>
                                            )}
                                        </div>
                                    </div>

                                    {/* Expanded resource requirements */}
                                    {isExpanded && t.requirements?.length > 0 && (
                                        <div className="pt-2 border-t border-border space-y-1.5">
                                            <div className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Resource Requirements</div>
                                            <div className="flex flex-wrap gap-1.5">
                                                {t.requirements.map((r, i) => (
                                                    <span key={i} className="inline-flex items-center gap-1 rounded bg-muted border border-input px-2 py-0.5 text-[11px]">
                                                        <Badge variant="outline" className="text-[10px] py-0 px-1 border-input">{r.resourceType}</Badge>
                                                        {r.resourceName || `ID:${r.resourceId}`}
                                                        <span className="text-muted-foreground">× {Number(r.quantity).toFixed(0)}</span>
                                                    </span>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {/* Actions */}
                                    <div className="flex items-center justify-end gap-1 pt-1 border-t border-border">
                                        <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2.5">
                                            <Link href={`/detour-services/${t.id}`}>
                                                <Eye className="h-3.5 w-3.5 mr-1" /> View
                                            </Link>
                                        </Button>
                                        {canEdit && (
                                            <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2.5">
                                                <Link href={`/detour-services/${t.id}/edit`}>
                                                    <Edit className="h-3.5 w-3.5 mr-1" /> Edit
                                                </Link>
                                            </Button>
                                        )}
                                        {canDelete && (
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                className="h-8 text-xs px-2.5 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                                                onClick={() => setTemplateToDelete(t.id)}
                                            >
                                                <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete
                                            </Button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* ── Desktop table (≥ md) ── */}
                    <div className="hidden md:block rounded-xl border border-border overflow-hidden">
                        <Table>
                            <TableHeader className="bg-muted/40">
                                <TableRow className="hover:bg-transparent border-border">
                                    <TableHead className="h-10 w-8"></TableHead>
                                    <TableHead className="h-10">Code</TableHead>
                                    <TableHead className="h-10">Template Name</TableHead>
                                    <TableHead className="h-10 text-right">Vehicles</TableHead>
                                    <TableHead className="h-10 text-right">Operators</TableHead>
                                    {showLabourCol && <TableHead className="h-10 text-right">Labourers</TableHead>}
                                    <TableHead className="h-10">Bundle Billing</TableHead>
                                    <TableHead className="h-10 text-right">Bundle Cost/Day</TableHead>
                                    <TableHead className="h-10">Status</TableHead>
                                    <TableHead className="h-10 text-right">Actions</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {isLoading ? (
                                    <TableRow><TableCell colSpan={showLabourCol ? 10 : 9} className="text-center py-4">Loading...</TableCell></TableRow>
                                ) : paginated.length === 0 ? (
                                    <TableRow><TableCell colSpan={showLabourCol ? 10 : 9} className="text-center py-8 text-muted-foreground">No templates found.</TableCell></TableRow>
                                ) : paginated.map((t) => (
                                    <Fragment key={t.id}>
                                        <TableRow
                                            key={t.id}
                                            className="hover:bg-muted/40 border-border cursor-pointer"
                                            onClick={() => setExpandedRow(expandedRow === t.id ? null : t.id)}
                                        >
                                            <TableCell className="pl-4">
                                                {t.requirements?.length > 0
                                                    ? expandedRow === t.id
                                                        ? <ChevronDown className="h-4 w-4 text-muted-foreground" />
                                                        : <ChevronRight className="h-4 w-4 text-muted-foreground" />
                                                    : null}
                                            </TableCell>
                                            <TableCell className="font-medium text-xs text-muted-foreground">{t.templateCode}</TableCell>
                                            <TableCell className="font-medium">{t.name}</TableCell>
                                            <TableCell className="text-right">{t.vehicleCount}</TableCell>
                                            <TableCell className="text-right">{t.operatorCount}</TableCell>
                                            {showLabourCol && <TableCell className="text-right">{t.labourCount ?? 0}</TableCell>}
                                            <TableCell>
                                                {t.bundleCostEnabled
                                                    ? <Badge className="bg-blue-600 hover:bg-blue-700">Enabled</Badge>
                                                    : <Badge variant="secondary">Disabled</Badge>}
                                            </TableCell>
                                            <TableCell className="text-right">
                                                {t.bundleCostEnabled
                                                    ? <><CurrencySymbol symbol={currencySymbol} /> {Number(t.bundleCostPerDay).toFixed(2)}</>
                                                    : "—"}
                                            </TableCell>
                                            <TableCell>
                                                <StatusBadge status={t.status} />
                                            </TableCell>
                                            <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                                                <div className="flex justify-end gap-1">
                                                    <Button variant="ghost" size="icon" asChild>
                                                        <Link href={`/detour-services/${t.id}`}><Eye className="h-4 w-4" /></Link>
                                                    </Button>
                                                    {canEdit && (
                                                        <Button variant="ghost" size="icon" asChild>
                                                            <Link href={`/detour-services/${t.id}/edit`}><Edit className="h-4 w-4" /></Link>
                                                        </Button>
                                                    )}
                                                    {canDelete && (
                                                        <Button variant="ghost" size="icon" onClick={() => setTemplateToDelete(t.id)}>
                                                            <Trash2 className="h-4 w-4 text-red-500" />
                                                        </Button>
                                                    )}
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                        {expandedRow === t.id && t.requirements?.length > 0 && (
                                            <TableRow key={`${t.id}-reqs`} className="bg-muted/20">
                                                <TableCell colSpan={showLabourCol ? 10 : 9} className="py-3 px-6">
                                                    <div className="text-xs font-medium text-muted-foreground mb-2">Resource Requirements</div>
                                                    <div className="flex flex-wrap gap-2">
                                                        {t.requirements.map((r, i) => (
                                                            <span key={i} className="inline-flex items-center gap-1 rounded-lg bg-muted border border-border px-3 py-1 text-xs">
                                                                <Badge variant="outline" className="text-xs py-0 px-1">{r.resourceType}</Badge>
                                                                {r.resourceName || `ID:${r.resourceId}`}
                                                                <span className="text-muted-foreground">× {Number(r.quantity).toFixed(0)}</span>
                                                            </span>
                                                        ))}
                                                    </div>
                                                </TableCell>
                                            </TableRow>
                                        )}
                                    </Fragment>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                    <PaginationControls page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} />
                </CardContent>
            </Card>

            <AlertDialog open={!!templateToDelete} onOpenChange={(open) => !open && setTemplateToDelete(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete Detour Template</AlertDialogTitle>
                        <AlertDialogDescription>
                            This action cannot be undone. The template and its resource requirements will be permanently deleted.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={() => deleteTemplate(templateToDelete)}>
                            Delete
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    );
}
