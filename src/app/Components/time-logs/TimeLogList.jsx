"use client";
import { truncateString } from "@/app/lib/utils";
import { useState, useEffect, useRef } from "react";
import { format } from "date-fns";
import { Eye, Pencil, Trash2, Search, X, Check, XCircle, Clock } from "lucide-react";
import { formatShiftLabel } from "@/app/lib/shift-utils";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, } from "@/app/Components/ui/table";
import { Badge } from "@/app/Components/ui/badge";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, } from "@/app/Components/ui/alert-dialog";
import { toast } from "sonner";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import Link from "next/link";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";
import { PaginationControls } from "@/app/Components/common/PaginationControls";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AssignmentQuickViewDialog } from "@/app/Components/assignments/AssignmentQuickViewDialog";
import { CustomerLink } from "@/app/Components/customers/CustomerLink";
import { ProjectLink } from "@/app/Components/projects/ProjectLink";

function ShiftTimeBadge({ log, className = "" }) {
    if (!log.isTimedShift || !log.shiftStartAt) return null;
    const label = formatShiftLabel(log.shiftStartAt, log.workedHours);
    return (
        <span className={`inline-flex items-center gap-1 text-[10px] font-medium text-blue-600 dark:text-blue-400 ${className}`}>
            <Clock className="h-2.5 w-2.5" /> {label}
        </span>
    );
}

export function TimeLogList() {
    const queryClient = useQueryClient();
    const [page, setPage] = useState(1);
    const [perPage, setPerPage] = useState(50);
    const [searchTerm, setSearchTerm] = useState("");
    const [dateFrom, setDateFrom] = useState(undefined);
    const [dateTo, setDateTo] = useState(undefined);
    const [deleteId, setDeleteId] = useState(null);
    const [quickViewAssignmentId, setQuickViewAssignmentId] = useState(null);
    const [editingId, setEditingId] = useState(null);
    const [editValue, setEditValue] = useState("");
    const inputRef = useRef(null);
    const { can, loading: permsLoading } = usePermissions();
    const canView = can("Daily Time Logs", "View");
    const canEdit = can("Daily Time Logs", "Edit");
    const canDelete = can("Daily Time Logs", "Delete");

    const [selectedIds, setSelectedIds] = useState([]);
    const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);

    // Debounced search term for query key
    const [debouncedSearch, setDebouncedSearch] = useState(searchTerm);
    useEffect(() => {
        const timer = setTimeout(() => setDebouncedSearch(searchTerm), 500);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    // Reset selected IDs when query parameters change
    useEffect(() => {
        setSelectedIds([]);
    }, [page, perPage, debouncedSearch, dateFrom, dateTo]);

    // Refetch when the tab/window regains focus (catches navigating back from create page)
    useEffect(() => {
        const handleFocus = () => {
            queryClient.invalidateQueries({ queryKey: ["time-logs"], refetchType: "all" });
        };
        window.addEventListener("focus", handleFocus);
        return () => window.removeEventListener("focus", handleFocus);
    }, [queryClient]);

    const { data, isLoading: loading } = useQuery({
        queryKey: ["time-logs", page, perPage, debouncedSearch, dateFrom, dateTo],
        queryFn: async () => {
            const params = new URLSearchParams();
            params.append("page", page.toString());
            params.append("perPage", perPage.toString());
            if (debouncedSearch) params.append("search", debouncedSearch);
            if (dateFrom) params.append("from", dateFrom.toISOString());
            if (dateTo) params.append("to", dateTo.toISOString());
            const res = await fetch(`/api/time-logs?${params.toString()}`);
            if (!res.ok) throw new Error("Failed to fetch time logs");
            return res.json();
        },
        enabled: !permsLoading && canView,
        staleTime: 0,
        refetchOnWindowFocus: true,
    });

    const logs = data?.timeLogs || [];
    const total = data?.total || 0;

    const isAllSelected = logs.length > 0 && logs.every(log => selectedIds.includes(log.id));

    const toggleSelectAll = () => {
        if (isAllSelected) {
            const currentIds = logs.map(l => l.id);
            setSelectedIds(prev => prev.filter(id => !currentIds.includes(id)));
        } else {
            const currentIds = logs.map(l => l.id);
            setSelectedIds(prev => {
                const unique = new Set([...prev, ...currentIds]);
                return Array.from(unique);
            });
        }
    };

    const { mutate: deleteTimeLog, isPending: isDeleting } = useMutation({
        mutationFn: async (id) => {
            const res = await fetch(`/api/time-logs/${id}`, { method: "DELETE" });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || "Failed to delete time log");
            return data;
        },
        onSuccess: () => {
            toast.success("Time log deleted permanently");
            queryClient.invalidateQueries({ queryKey: ["time-logs"], refetchType: "all" });
        },
        onError: (error) => {
            toast.error(error.message);
        },
        onSettled: () => {
            setDeleteId(null);
        }
    });

    const { mutate: bulkDeleteTimeLogs, isPending: isBulkDeleting } = useMutation({
        mutationFn: async (ids) => {
            const res = await fetch("/api/time-logs", {
                method: "DELETE",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ids }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || "Failed to delete time logs");
            return data;
        },
        onSuccess: (data) => {
            toast.success(data.message || "Selected time logs deleted successfully");
            setSelectedIds([]);
            setIsBulkDeleteOpen(false);
            queryClient.invalidateQueries({ queryKey: ["time-logs"], refetchType: "all" });
        },
        onError: (error) => {
            toast.error(error.message);
        }
    });

    const { mutate: updateTimeLog, isPending: isSaving } = useMutation({
        mutationFn: async ({ id, hours, quantity }) => {
            const body = {};
            if (hours !== undefined) body.workedHours = hours;
            if (quantity !== undefined) body.quantity = quantity;
            const res = await fetch(`/api/time-logs/${id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || "Failed to update time log");
            return data;
        },
        onSuccess: () => {
            toast.success("Time log updated successfully");
            setEditingId(null);
            queryClient.invalidateQueries({ queryKey: ["time-logs"], refetchType: "all" });
        },
        onError: (error) => {
            toast.error(error.message);
        }
    });

    useEffect(() => {
        if (editingId && inputRef.current) {
            inputRef.current.focus();
        }
    }, [editingId]);

    const handleDeleteClick = (id) => {
        setDeleteId(id);
    };

    const handleConfirmDelete = () => {
        if (!deleteId) return;
        deleteTimeLog(deleteId);
    };

    const handleConfirmBulkDelete = () => {
        if (selectedIds.length === 0) return;
        bulkDeleteTimeLogs(selectedIds);
    };

    const clearFilters = () => {
        setSearchTerm("");
        setDateFrom(undefined);
        setDateTo(undefined);
        setPage(1);
    };
    // Inline Editing Handlers
    const startEditing = (log) => {
        setEditingId(log.id);
        const isQtyBased = log.blockType === "MATERIAL" || (log.blockType === "LABOUR" && log.labourMode !== "PERSON");
        setEditValue(isQtyBased ? (log.quantity || 0).toString() : log.workedHours.toString());
    };
    const cancelEditing = () => {
        setEditingId(null);
        setEditValue("");
    };
    const saveEditing = async (id) => {
        const val = parseFloat(editValue);
        const isQtyBased = (() => { const l = logs.find(x => x.id === id); return l?.blockType === "MATERIAL" || (l?.blockType === "LABOUR" && l?.labourMode !== "PERSON"); })();
        if (isQtyBased) {
            if (isNaN(val) || val < 0) {
                toast.error("Please enter a valid quantity");
                return;
            }
            updateTimeLog({ id, quantity: val });
        } else {
            if (isNaN(val) || val < 0 || val > 24) {
                toast.error("Please enter a valid number between 0 and 24");
                return;
            }
            updateTimeLog({ id, hours: val });
        }
    };
    const handleKeyDown = (e, id) => {
        if (e.key === "Enter") {
            saveEditing(id);
        }
        else if (e.key === "Escape") {
            cancelEditing();
        }
    };
    if (permsLoading) {
        return (<Card className="border-border">
                <CardHeader><CardTitle>Loading permissions...</CardTitle></CardHeader>
            </Card>);
    }
    if (!canView) {
        return <div className="p-6 text-center text-muted-foreground">You do not have permission to view daily time logs.</div>;
    }
    return (<>
    <Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
            <CardHeader>
                <CardTitle>Daily Time Logs</CardTitle>
                <CardDescription>
                    Manage daily vehicle and operator time logs.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <div className="flex flex-col md:flex-row gap-4 mb-6">
                    <div className="relative flex-1">
                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4"/>
                        <Input placeholder="Search code, customer, vehicle..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="pl-9 rounded-lg"/>
                    </div>
                    <div className="w-full md:w-auto min-w-[150px]">
                        <FormattedDatePicker value={dateFrom} onChange={setDateFrom} placeholder="From Date"/>
                    </div>
                    <div className="w-full md:w-auto min-w-[150px]">
                        <FormattedDatePicker value={dateTo} onChange={setDateTo} placeholder="To Date"/>
                    </div>
                    {(searchTerm || dateFrom || dateTo) && (<Button variant="ghost" onClick={clearFilters} className="px-3">
                            <X className="h-4 w-4 mr-2"/> Clear
                        </Button>)}
                </div>

                {selectedIds.length > 0 && (
                    <div className="flex items-center justify-between bg-primary/5 dark:bg-primary/10 border border-primary/20 p-4 rounded-xl mb-4 transition-all duration-300 animate-in fade-in slide-in-from-top-4">
                        <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-primary dark:text-primary-foreground bg-primary/10 dark:bg-primary/20 px-2.5 py-1 rounded-lg">
                                {selectedIds.length} selected
                            </span>
                            <span className="text-sm text-muted-foreground">time logs selected for bulk action.</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <Button 
                                variant="ghost" 
                                size="sm"
                                onClick={() => setSelectedIds([])}
                                className="text-xs hover:bg-muted text-muted-foreground"
                            >
                                Cancel
                            </Button>
                            <Button 
                                variant="destructive" 
                                size="sm"
                                onClick={() => setIsBulkDeleteOpen(true)}
                                className="text-xs flex items-center gap-1.5 rounded-lg shadow-sm"
                            >
                                <Trash2 className="h-3.5 w-3.5" /> Delete Selected
                            </Button>
                        </div>
                    </div>
                )}

                {/* ── Mobile card list (< md) ── */}
                <div className="block md:hidden space-y-3">
                    <div className="flex items-center justify-between px-1 py-2 text-xs border-b border-border">
                        {canDelete && (
                            <label className="flex items-center gap-2 font-medium text-muted-foreground cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={isAllSelected}
                                    onChange={toggleSelectAll}
                                    className="rounded border-input text-primary h-4 w-4 cursor-pointer"
                                />
                                {isAllSelected ? "Select None" : "Select All Page"}
                            </label>
                        )}
                        <span className="text-muted-foreground">Total: {total} entries</span>
                    </div>

                    {loading ? (
                        <div className="py-12 text-center text-muted-foreground text-sm">Loading...</div>
                    ) : logs.length === 0 ? (
                        <div className="py-12 text-center text-muted-foreground text-sm">No time logs found.</div>
                    ) : logs.map((log) => {
                        const isQtyBased = log.blockType === "MATERIAL" || (log.blockType === "LABOUR" && log.labourMode !== "PERSON");
                        const canEditThisLog = canEdit;
                        const isSelected = selectedIds.includes(log.id);

                        return (
                            <div
                                key={log.id}
                                className={`rounded-xl border p-4 space-y-3 hover:shadow-sm transition-all relative ${
                                    isSelected
                                        ? "border-primary/40 bg-primary/5 dark:bg-primary/10"
                                        : "border-border bg-card"
                                }`}
                            >
                                {/* Selection Checkbox Absolute Position */}
                                {canDelete && (
                                    <div className="absolute top-4 left-4 z-10">
                                        <input
                                            type="checkbox"
                                            checked={isSelected}
                                            onChange={(e) => {
                                                if (e.target.checked) {
                                                    setSelectedIds(prev => [...prev, log.id]);
                                                } else {
                                                    setSelectedIds(prev => prev.filter(id => id !== log.id));
                                                }
                                            }}
                                            className="rounded border-input text-primary focus:ring-primary h-4.5 w-4.5 cursor-pointer"
                                        />
                                    </div>
                                )}

                                {/* Main Block Details (padded left to prevent overlapping with checkbox if visible) */}
                                <div className={canDelete ? "pl-7" : ""}>
                                    {/* Date & Assignment row */}
                                    <div className="flex items-start justify-between gap-2">
                                        <div>
                                            <div className="font-semibold text-foreground text-sm">
                                                {format(new Date(log.date), "dd MMM yyyy")}
                                            </div>
                                            <div className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-1.5">
                                                {log.assignment ? (
                                                    <button type="button" onClick={() => setQuickViewAssignmentId(log.assignment.id)} className="font-mono bg-muted px-1.5 py-0.5 rounded text-blue-600 dark:text-blue-400 hover:underline">
                                                        {log.assignment.assignmentCode}
                                                    </button>
                                                ) : (
                                                    <span className="font-mono bg-muted px-1.5 py-0.5 rounded">-</span>
                                                )}
                                                <Badge variant="outline" className="text-[10px] py-0 px-1 font-normal uppercase">
                                                    {log.blockType || "VEHICLE"}
                                                </Badge>
                                            </div>
                                            <ShiftTimeBadge log={log} className="mt-1"/>
                                        </div>
                                        <div className="flex items-center gap-1">
                                            {log.isWeekend && <Badge variant="secondary" className="text-[9px] px-1 py-0 h-4">Weekend</Badge>}
                                            {log.isHoliday && <Badge variant="secondary" className="text-[9px] px-1 py-0 h-4 bg-blue-100 dark:bg-blue-500/15 text-blue-700">Holiday</Badge>}
                                            {log.autoGenerated ? (
                                                <Badge variant="secondary" className="text-[9px] px-1 py-0 h-4">Auto</Badge>
                                            ) : (
                                                <Badge variant="outline" className="text-[9px] px-1 py-0 h-4">Manual</Badge>
                                            )}
                                        </div>
                                    </div>

                                    {/* Customer / Project */}
                                    <div className="text-xs text-foreground mt-2 font-medium">
                                        {log.customer ? (
                                            <CustomerLink customerId={log.customerId} className="hover:underline text-left">{log.customer.companyName}</CustomerLink>
                                        ) : <span className="italic text-muted-foreground">Internal</span>}
                                        {log.project && (
                                            <span className="text-muted-foreground font-normal">
                                                {" · "}
                                                <ProjectLink projectId={log.projectId} className="hover:underline text-left">{log.project.name}</ProjectLink>
                                            </span>
                                        )}
                                    </div>

                                    {/* Resource display details */}
                                    <div className="text-xs text-muted-foreground mt-1 bg-muted/40 p-2.5 rounded-lg border border-border">
                                        {log.blockType === "VEHICLE" && log.vehicle ? (
                                            <div className="space-y-0.5">
                                                <div><strong>Vehicle:</strong> {log.vehicle.vehicleCode} ({log.vehicle.regNo})</div>
                                                {log.operator && <div className="text-[11px] text-muted-foreground">Operator: {log.operator.name}</div>}
                                            </div>
                                        ) : log.blockType === "OPERATOR" && log.operator ? (
                                            <div><strong>Operator:</strong> {log.operator.name}</div>
                                        ) : log.blockType === "MATERIAL" && log.material ? (
                                            <div><strong>Material:</strong> {log.material.name}</div>
                                        ) : log.blockType === "LABOUR" && log.labour ? (
                                            <div><strong>Labour:</strong> {log.labour.labourType}</div>
                                        ) : (
                                            <div className="italic text-muted-foreground text-[11px]">{log.resourceNameSnapshot || "—"}</div>
                                        )}
                                    </div>

                                    {/* Inline editable value section */}
                                    <div className="mt-3 flex items-center justify-between p-2 rounded-lg bg-muted/40 border border-border">
                                        <span className="text-xs font-semibold text-muted-foreground">
                                            {isQtyBased ? "Logged Qty:" : "Logged Hours:"}
                                        </span>
                                        <div className="relative flex items-center h-8">
                                            {editingId === log.id ? (
                                                <div className="flex items-center gap-1.5">
                                                    {isQtyBased ? (
                                                        <Input ref={inputRef} type="number" step="1" min="0" value={editValue} onChange={(e) => setEditValue(e.target.value)} onKeyDown={(e) => handleKeyDown(e, log.id)} className="h-7 w-20 text-center px-1 text-xs bg-background" disabled={isSaving}/>
                                                    ) : (
                                                        <Input ref={inputRef} type="number" step="0.5" min="0" max="24" value={editValue} onChange={(e) => setEditValue(e.target.value)} onKeyDown={(e) => handleKeyDown(e, log.id)} className="h-7 w-20 text-center px-1 text-xs bg-background" disabled={isSaving}/>
                                                    )}
                                                    <Button size="icon" variant="ghost" className="h-7 w-7 text-green-600 hover:bg-green-50 dark:hover:bg-green-500/15 shrink-0" onClick={() => saveEditing(log.id)} disabled={isSaving}>
                                                        <Check className="h-4 w-4"/>
                                                    </Button>
                                                    <Button size="icon" variant="ghost" className="h-7 w-7 text-red-500 hover:bg-red-50 dark:hover:bg-red-500/15 shrink-0" onClick={cancelEditing} disabled={isSaving}>
                                                        <XCircle className="h-4 w-4"/>
                                                    </Button>
                                                </div>
                                            ) : (
                                                <button
                                                    type="button"
                                                    disabled={!canEditThisLog}
                                                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded appearance-none bg-transparent border-0 text-left ${
                                                        canEditThisLog ? "cursor-pointer hover:bg-accent" : "cursor-default"
                                                    }`}
                                                    onClick={canEditThisLog ? () => startEditing(log) : undefined}
                                                >
                                                    <span className="text-sm font-bold text-foreground">
                                                        {isQtyBased ? (log.quantity ?? "—") : (log.workedHours || 0).toFixed(2)}
                                                    </span>
                                                    {canEditThisLog && <Pencil className="h-3 w-3 text-muted-foreground/50"/>}
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {/* Action Buttons row */}
                                    <div className="flex items-center justify-end gap-1.5 pt-2 mt-1 border-t border-border/80">
                                        {canView && (
                                            <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2">
                                                <Link href={`/time-logs/${log.id}`}>
                                                    <Eye className="h-3.5 w-3.5 mr-1" /> Details
                                                </Link>
                                            </Button>
                                        )}
                                        {canEditThisLog && (
                                            <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2">
                                                <Link href={`/time-logs/${log.id}/edit`}>
                                                    <Pencil className="h-3.5 w-3.5 mr-1" /> Edit
                                                </Link>
                                            </Button>
                                        )}
                                        {canDelete && (
                                            <Button variant="ghost" size="sm" className="h-8 text-xs px-2 text-red-500 hover:text-red-655 hover:bg-red-50 dark:hover:bg-red-950/20" onClick={() => handleDeleteClick(log.id)}>
                                                <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete
                                            </Button>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* ── Desktop table (≥ md) ── */}
                <div className="hidden md:block rounded-xl border border-border overflow-hidden">
                    <Table>
                        <TableHeader className="bg-muted/40 hover:bg-muted/60">
                            <TableRow className="hover:bg-transparent border-border">
                                {canDelete && (
                                    <TableHead className="h-10 w-[40px] pl-4">
                                        <input
                                            type="checkbox"
                                            checked={isAllSelected}
                                            onChange={toggleSelectAll}
                                            className="rounded border-input text-primary focus:ring-primary h-4 w-4 cursor-pointer align-middle"
                                        />
                                    </TableHead>
                                )}
                                <TableHead className="h-10">Date</TableHead>
                                <TableHead className="h-10">Assignment</TableHead>
                                <TableHead className="h-10">Customer</TableHead>
                                <TableHead className="h-10">Resource</TableHead>
                                <TableHead className="h-10 text-center">Type</TableHead>
                                <TableHead className="h-10 text-center w-[120px]">Hours / Qty</TableHead>
                                <TableHead className="h-10 text-center">Flags</TableHead>
                                <TableHead className="h-10 text-center">Status</TableHead>
                                <TableHead className="h-10 text-right">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {loading ? (<TableRow><TableCell colSpan={canDelete ? 10 : 9} className="h-24 text-center">Loading...</TableCell></TableRow>) : logs.length === 0 ? (<TableRow><TableCell colSpan={canDelete ? 10 : 9} className="h-24 text-center">No logs found.</TableCell></TableRow>) : (logs.map((log) => {
                                const isQtyBased = log.blockType === "MATERIAL" || (log.blockType === "LABOUR" && log.labourMode !== "PERSON");
                                const canEditThisLog = canEdit;
                                return (<TableRow key={log.id} className="group hover:bg-muted/40 border-border transition-colors">
                                        {canDelete && (
                                            <TableCell className="w-[40px] pl-4">
                                                <input
                                                    type="checkbox"
                                                    checked={selectedIds.includes(log.id)}
                                                    onChange={(e) => {
                                                        if (e.target.checked) {
                                                            setSelectedIds(prev => [...prev, log.id]);
                                                        } else {
                                                            setSelectedIds(prev => prev.filter(id => id !== log.id));
                                                        }
                                                    }}
                                                    className="rounded border-input text-primary focus:ring-primary h-4 w-4 cursor-pointer align-middle"
                                                />
                                            </TableCell>
                                        )}
                                        <TableCell className="w-[120px]">
                                            <div>{format(new Date(log.date), "dd MMM yyyy")}</div>
                                            <ShiftTimeBadge log={log} className="mt-0.5"/>
                                        </TableCell>
                                        <TableCell>
                                            {log.assignment ? (
                                                <button type="button" onClick={() => setQuickViewAssignmentId(log.assignment.id)} className="font-mono text-xs bg-muted px-2 py-1 rounded-md text-blue-600 dark:text-blue-400 hover:underline">
                                                    {log.assignment.assignmentCode}
                                                </button>
                                            ) : (
                                                <span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">-</span>
                                            )}
                                        </TableCell>
                                        <TableCell className="max-w-[150px] truncate">
                                            {log.customer ? (
                                                <CustomerLink customerId={log.customerId}>
                                                    <span title={log.customer.companyName}>{truncateString(log.customer.companyName, 20)}</span>
                                                </CustomerLink>
                                            ) : (
                                                <span className="text-muted-foreground italic text-xs">Internal</span>
                                            )}
                                            {log.project && (
                                                <div className="text-[11px] text-muted-foreground truncate">
                                                    <ProjectLink projectId={log.projectId}>
                                                        <span title={log.project.name}>{truncateString(log.project.name, 20)}</span>
                                                    </ProjectLink>
                                                </div>
                                            )}
                                        </TableCell>
                                        <TableCell className="max-w-[200px] min-w-0">
                                            {log.blockType === "VEHICLE" && log.vehicle ? (
                                                <div className="flex flex-col min-w-0">
                                                    <span className="font-semibold truncate text-foreground" title={log.vehicle.vehicleCode || "—"}>
                                                        {log.vehicle.vehicleCode || "—"}
                                                    </span>
                                                    <span className="text-xs text-muted-foreground truncate" title={`${log.vehicle.brand?.name || ""} ${log.vehicle.model?.name || ""} (${log.vehicle.regNo || ""})`}>
                                                        {log.vehicle.brand?.name || ""} {log.vehicle.model?.name || ""} ({log.vehicle.regNo || ""})
                                                    </span>
                                                    {log.operator && (
                                                        <span className="text-[11px] text-muted-foreground truncate block font-light" title={`Operator: ${log.operator.name}`}>
                                                            Operator: {log.operator.name}
                                                        </span>
                                                    )}
                                                </div>
                                            ) : log.blockType === "OPERATOR" && log.operator ? (
                                                <div className="flex flex-col min-w-0">
                                                    <span className="font-medium truncate" title={log.operator.name}>
                                                        {log.operator.name}
                                                    </span>
                                                </div>
                                            ) : log.blockType === "MATERIAL" && log.material ? (
                                                <div className="flex flex-col min-w-0">
                                                    <span className="font-medium truncate" title={log.material.name}>
                                                        {log.material.name}
                                                    </span>
                                                </div>
                                            ) : log.blockType === "LABOUR" && log.labour ? (
                                                <div className="flex flex-col min-w-0">
                                                    <span className="font-medium truncate" title={log.labour.labourType}>
                                                        {log.labour.labourType}
                                                    </span>
                                                </div>
                                            ) : (
                                                <div className="flex flex-col min-w-0">
                                                    <span className="text-xs text-muted-foreground italic truncate" title={log.resourceNameSnapshot || "—"}>
                                                        {log.resourceNameSnapshot || "—"}
                                                    </span>
                                                </div>
                                            )}
                                        </TableCell>
                                        <TableCell className="text-center">
                                            <Badge variant="outline" className="font-normal text-xs">
                                                {log.blockType || "VEHICLE"}
                                            </Badge>
                                        </TableCell>
                                        <TableCell className="text-center relative p-0 h-14">
                                            {editingId === log.id ? (
                                                <div className="absolute inset-0 flex items-center justify-center p-1 bg-background z-10">
                                                    <div className="flex items-center gap-1 w-full max-w-[140px]">
                                                        {isQtyBased ? (
                                                            <Input ref={inputRef} type="number" step="1" min="0" value={editValue} onChange={(e) => setEditValue(e.target.value)} onKeyDown={(e) => handleKeyDown(e, log.id)} className="h-7 text-center px-1 text-sm bg-transparent border-input focus:ring-1 focus:ring-primary" disabled={isSaving}/>
                                                        ) : (
                                                            <Input ref={inputRef} type="number" step="0.5" min="0" max="24" value={editValue} onChange={(e) => setEditValue(e.target.value)} onKeyDown={(e) => handleKeyDown(e, log.id)} className="h-7 text-center px-1 text-sm bg-transparent border-input focus:ring-1 focus:ring-primary" disabled={isSaving}/>
                                                        )}
                                                        <Button size="icon" variant="ghost" className="h-7 w-7 text-green-600 hover:text-green-700 hover:bg-green-50 dark:hover:bg-green-500/15 shrink-0" onClick={() => saveEditing(log.id)} disabled={isSaving}>
                                                            <Check className="h-4 w-4"/>
                                                        </Button>
                                                        <Button size="icon" variant="ghost" className="h-7 w-7 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-500/15 shrink-0" onClick={cancelEditing} disabled={isSaving}>
                                                            <XCircle className="h-4 w-4"/>
                                                        </Button>
                                                    </div>
                                                </div>
                                            ) : isQtyBased ? (
                                                <button
                                                    type="button"
                                                    disabled={!canEditThisLog}
                                                    className={`w-full h-full flex items-center justify-center transition-colors appearance-none bg-transparent border-0 ${canEditThisLog ? "cursor-pointer hover:bg-muted" : "cursor-default"}`}
                                                    onClick={canEditThisLog ? () => startEditing(log) : undefined}
                                                    title={canEditThisLog ? "Click to edit quantity" : undefined}
                                                >
                                                    <span className="font-medium text-muted-foreground">{log.quantity ?? "—"}</span>
                                                    {canEditThisLog && <Pencil className="h-3 w-3 ml-2 text-muted-foreground/40"/>}
                                                </button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    disabled={!canEditThisLog}
                                                    className={`w-full h-full flex items-center justify-center transition-colors appearance-none bg-transparent border-0 ${canEditThisLog ? "cursor-pointer hover:bg-muted" : "cursor-default"}`}
                                                    onClick={canEditThisLog ? () => startEditing(log) : undefined}
                                                    title={canEditThisLog ? "Click to edit hours" : undefined}
                                                >
                                                    <span className="font-medium">{(log.workedHours || 0).toFixed(2)}</span>
                                                    {canEditThisLog && <Pencil className="h-3 w-3 ml-2 text-muted-foreground/40"/>}
                                                </button>
                                            )}
                                        </TableCell>
                                        <TableCell className="text-center">
                                            <div className="flex justify-center gap-1">
                                                {log.isWeekend ? <Badge variant="secondary" className="text-[10px] px-1 h-5">W</Badge> : null}
                                                {log.isHoliday ? <Badge variant="secondary" className="text-[10px] px-1 h-5 bg-blue-100 dark:bg-blue-500/15 text-blue-700 hover:bg-blue-100 dark:hover:bg-blue-500/15">H</Badge> : null}
                                            </div>
                                        </TableCell>
                                        <TableCell className="text-center">
                                            {log.autoGenerated ? (<Badge variant="secondary" className="text-xs">Auto</Badge>) : (<Badge variant="outline" className="text-xs">Manual</Badge>)}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end gap-1">
                                                {canView && (<Link href={`/time-logs/${log.id}`}>
                                                        <Button variant="ghost" size="icon" className="h-8 w-8 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/15">
                                                            <Eye className="h-4 w-4"/>
                                                        </Button>
                                                    </Link>)}
                                                {canEditThisLog && (<Link href={`/time-logs/${log.id}/edit`}>
                                                        <Button variant="ghost" size="icon" className="h-8 w-8">
                                                            <Pencil className="h-4 w-4"/>
                                                        </Button>
                                                    </Link>)}
                                                {canDelete && (<Button variant="ghost" size="icon" className="h-8 w-8 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-500/15" onClick={() => handleDeleteClick(log.id)}>
                                                        <Trash2 className="h-4 w-4"/>
                                                    </Button>)}
                                            </div>
                                        </TableCell>
                                    </TableRow>);
                            }))}
                        </TableBody>
                    </Table>
                </div>

                <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
                    <div>
                        Showing {logs.length} of {total} entries
                    </div>
                    <PaginationControls page={page} pageSize={perPage} total={total} onPageChange={setPage} onPageSizeChange={setPerPage}/>
                </div>

                <AlertDialog open={!!deleteId} onOpenChange={(open) => !open && setDeleteId(null)}>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>Delete Time Log?</AlertDialogTitle>
                            <AlertDialogDescription>
                                This will <strong>permanently delete</strong> this time log.
                                <br />If this was auto-generated, it will not be re-created unless the assignment is updated.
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

                <AlertDialog open={isBulkDeleteOpen} onOpenChange={(open) => !open && setIsBulkDeleteOpen(false)}>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>Delete Multiple Time Logs?</AlertDialogTitle>
                            <AlertDialogDescription>
                                Are you sure you want to permanently delete the <strong>{selectedIds.length}</strong> selected time logs?
                                <br />This action cannot be undone. If any of these logs were auto-generated, they will not be re-created automatically.
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel disabled={isBulkDeleting}>Cancel</AlertDialogCancel>
                            <AlertDialogAction 
                                onClick={(e) => {
                                    e.preventDefault();
                                    handleConfirmBulkDelete();
                                }} 
                                className="bg-red-600 hover:bg-red-700" 
                                disabled={isBulkDeleting}
                            >
                                {isBulkDeleting ? "Deleting..." : "Delete Permanently"}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            </CardContent>
        </Card>
        <AssignmentQuickViewDialog
            assignmentId={quickViewAssignmentId}
            open={!!quickViewAssignmentId}
            onOpenChange={(open) => !open && setQuickViewAssignmentId(null)}
        />
    </>);
}