"use client";
import { truncateString } from "@/app/lib/utils";
import { useState, useEffect } from "react";
import { format } from "date-fns";
import { Eye, Trash2, Search, Pencil } from "lucide-react";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/app/Components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import Link from "next/link";
import { toast } from "sonner";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { PaginationControls } from "@/app/Components/common/PaginationControls";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/app/Components/ui/alert-dialog";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { QuoteStatusBadge } from "@/app/Components/quotes/QuoteStatusBadge";
import { useSettings } from "@/app/Components/providers/SettingsProvider";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { canDeleteQuoteStatus } from "@/app/lib/quote-status";

function AssignmentState({ quote }) {
    const list = quote.assignments || [];
    if (list.length === 0) {
        return <span className="inline-flex items-center rounded-full border border-dashed border-border px-2 py-0.5 text-xs text-muted-foreground">Not created</span>;
    }
    return (
        <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400"
            title={list.map((a) => `${a.assignmentCode} (${a.status})`).join(", ")}>
            Created{list.length > 1 ? ` (${list.length})` : ""}
        </span>
    );
}

export function QuoteList() {
    const queryClient = useQueryClient();
    const [searchTerm, setSearchTerm] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(10);
    const { can, loading: permsLoading } = usePermissions();
    const { currencySymbol } = useSettings();
    const canView = can("Quotes", "View");
    const canEdit = can("Quotes", "Edit");
    const canDelete = can("Quotes", "Delete");

    useEffect(() => {
        const t = setTimeout(() => { setDebouncedSearch(searchTerm); setPage(1); }, 300);
        return () => clearTimeout(t);
    }, [searchTerm]);

    useEffect(() => {
        const handleFocus = () => {
            queryClient.invalidateQueries({ queryKey: ["quotes-list"], refetchType: "all" });
        };
        window.addEventListener("focus", handleFocus);
        return () => window.removeEventListener("focus", handleFocus);
    }, [queryClient]);

    const { data: result = { data: [], total: 0 }, isLoading: loading } = useQuery({
        queryKey: ["quotes-list", page, pageSize, debouncedSearch],
        queryFn: async () => {
            const params = new URLSearchParams({ page, perPage: pageSize });
            if (debouncedSearch) params.set("search", debouncedSearch);
            const response = await fetch(`/api/quotes?${params}`);
            if (!response.ok) throw new Error("Failed to load quotes");
            return response.json();
        },
        enabled: !permsLoading && canView,
        staleTime: 0,
        refetchOnWindowFocus: true,
        placeholderData: keepPreviousData,
    });
    const quotes = result.data || [];
    const total = result.total || 0;

    const [quoteToDelete, setQuoteToDelete] = useState(null);

    const { mutate: deleteQuote } = useMutation({
        mutationFn: async (id) => {
            const response = await fetch(`/api/quotes/${id}`, { method: "DELETE" });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "Failed to delete quote");
            return data;
        },
        onSuccess: () => {
            toast.success("Quote deleted successfully.");
            queryClient.invalidateQueries({ queryKey: ["quotes-list"], refetchType: "all" });
        },
        onError: (error) => { toast.error(error.message); },
        onSettled: () => { setQuoteToDelete(null); }
    });

    const confirmDelete = () => {
        if (!quoteToDelete) return;
        deleteQuote(quoteToDelete);
    };

    if (permsLoading) {
        return (
            <Card className="border-border">
                <CardHeader><CardTitle>Loading permissions...</CardTitle></CardHeader>
            </Card>
        );
    }
    if (!canView)
        return <div className="p-6 text-center text-muted-foreground">You do not have permission to view quotes.</div>;

    return (<Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
            <CardHeader className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 pb-4">
                <div className="space-y-1">
                    <CardTitle>Quotes</CardTitle>
                    <CardDescription>
                        Manage your quotations and their current revisions.
                    </CardDescription>
                </div>
                <div className="flex gap-2">
                    <div className="relative w-full sm:w-auto">
                        <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"/>
                        <Input placeholder="Search quotes..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-9 w-full sm:w-[250px] rounded-lg"/>
                    </div>
                </div>
            </CardHeader>
            <CardContent>
                {/* Mobile view */}
                <div className="block md:hidden space-y-3">
                    {loading ? (
                        <div className="py-12 text-center text-muted-foreground text-sm">Loading...</div>
                    ) : quotes.length === 0 ? (
                        <div className="py-12 text-center text-muted-foreground text-sm bg-muted/30 rounded-xl border border-dashed border-border">
                            No quotes found.
                        </div>
                    ) : (
                        quotes.map((quote) => (
                            <div key={quote.id} className="rounded-lg border border-border bg-card p-4 space-y-3 hover:shadow-xs transition-shadow duration-150">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <div className="font-semibold text-foreground text-sm truncate">
                                            {quote.customer?.companyName || <span className="italic text-muted-foreground">-</span>}
                                        </div>
                                        <div className="text-xs text-muted-foreground mt-0.5 font-mono">
                                            {quote.quoteNumber}{quote.revision > 1 ? ` (Rev ${quote.revision})` : ""}
                                        </div>
                                    </div>
                                    <QuoteStatusBadge status={quote.effectiveStatus} />
                                </div>
                                <div className="space-y-1.5 text-xs text-muted-foreground">
                                    <div className="flex items-center gap-2"><span>Assignment:</span> <AssignmentState quote={quote} /></div>
                                    {quote.project?.name && (
                                        <div><span className="text-muted-foreground">Project:</span> <span className="font-medium text-foreground">{quote.project.name}</span></div>
                                    )}
                                    <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                                        <div><span className="text-muted-foreground">Date:</span> <span className="font-medium text-foreground">{format(new Date(quote.date), "MMM d, yyyy")}</span></div>
                                        {quote.validUntil && (
                                            <div><span className="text-muted-foreground">Valid Until:</span> <span className="font-medium text-foreground">{format(new Date(quote.validUntil), "MMM d, yyyy")}</span></div>
                                        )}
                                    </div>
                                    <div className="flex items-center justify-between p-2 rounded-lg bg-muted/40 border border-border">
                                        <span className="text-xs text-muted-foreground">Total:</span>
                                        <span className="text-sm font-bold text-foreground flex items-center gap-0.5">
                                            <CurrencySymbol symbol={currencySymbol} />
                                            {new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2 }).format(quote.grandTotal)}
                                        </span>
                                    </div>
                                </div>
                                <div className="flex items-center justify-end gap-1.5 pt-1.5 border-t border-border/80">
                                    {canView && (
                                        <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2">
                                            <Link href={`/quotes/${quote.id}`}><Eye className="h-3.5 w-3.5 mr-1" /> View</Link>
                                        </Button>
                                    )}
                                    {canEdit && !["ACCEPTED", "SUPERSEDED"].includes(quote.status) && (
                                        <Button variant="ghost" size="sm" asChild className="h-8 text-xs px-2">
                                            <Link href={`/quotes/${quote.id}/edit`}><Pencil className="h-3.5 w-3.5 mr-1" /> Edit</Link>
                                        </Button>
                                    )}
                                    {canDelete && canDeleteQuoteStatus(quote.status) && (
                                        <Button variant="ghost" size="sm" className="h-8 text-xs px-2 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/20" onClick={() => setQuoteToDelete(quote.id)}>
                                            <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete
                                        </Button>
                                    )}
                                </div>
                            </div>
                        ))
                    )}
                </div>

                {/* Desktop view */}
                <div className="hidden md:block rounded-xl border border-border overflow-hidden">
                    <Table>
                        <TableHeader className="bg-muted/40 hover:bg-muted/60">
                            <TableRow className="hover:bg-transparent border-border">
                                <TableHead className="h-10">Quote #</TableHead>
                                <TableHead className="h-10">Date</TableHead>
                                <TableHead className="h-10">Customer</TableHead>
                                <TableHead className="h-10">Project</TableHead>
                                <TableHead className="h-10">Valid Until</TableHead>
                                <TableHead className="h-10 text-right">Amount</TableHead>
                                <TableHead className="h-10">Status</TableHead>
                                <TableHead className="h-10">Assignment</TableHead>
                                <TableHead className="h-10 text-right">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {loading ? (
                                <TableRow><TableCell colSpan={9} className="h-24 text-center">Loading...</TableCell></TableRow>
                            ) : quotes.length === 0 ? (
                                <TableRow><TableCell colSpan={9} className="text-center py-8 text-muted-foreground">No quotes found.</TableCell></TableRow>
                            ) : (quotes.map((quote) => (
                                <TableRow key={quote.id} className="group hover:bg-muted/40 border-border transition-colors">
                                    <TableCell className="font-medium">
                                        <div className="flex items-center gap-1.5">
                                            {quote.quoteNumber}{quote.revision > 1 ? ` (Rev ${quote.revision})` : ""}
                                        </div>
                                    </TableCell>
                                    <TableCell>{format(new Date(quote.date), "MMM d, yyyy")}</TableCell>
                                    <TableCell title={quote.customer?.companyName}>{truncateString(quote.customer?.companyName, 20) || "—"}</TableCell>
                                    <TableCell title={quote.project?.name}>{truncateString(quote.project?.name, 20) || "-"}</TableCell>
                                    <TableCell>{quote.validUntil ? format(new Date(quote.validUntil), "MMM d, yyyy") : "-"}</TableCell>
                                    <TableCell className="text-right font-bold">
                                        <span className="inline-flex items-center gap-0.5">
                                            <CurrencySymbol symbol={currencySymbol} />
                                            {new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2 }).format(quote.grandTotal)}
                                        </span>
                                    </TableCell>
                                    <TableCell><QuoteStatusBadge status={quote.effectiveStatus} /></TableCell>
                                    <TableCell><AssignmentState quote={quote} /></TableCell>
                                    <TableCell className="text-right">
                                        <div className="flex justify-end gap-1">
                                            {canView && (<Button variant="ghost" size="icon" asChild><Link href={`/quotes/${quote.id}`}><Eye className="h-4 w-4"/></Link></Button>)}
                                            {canEdit && !["ACCEPTED", "SUPERSEDED"].includes(quote.status) && (<Button variant="ghost" size="icon" asChild><Link href={`/quotes/${quote.id}/edit`}><Pencil className="h-4 w-4"/></Link></Button>)}
                                            {canDelete && canDeleteQuoteStatus(quote.status) && (<Button variant="ghost" size="icon" onClick={() => setQuoteToDelete(quote.id)} className="text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-500/15"><Trash2 className="h-4 w-4"/></Button>)}
                                        </div>
                                    </TableCell>
                                </TableRow>
                            )))}
                        </TableBody>
                    </Table>
                </div>
                <PaginationControls page={page} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize}/>
            </CardContent>
            <AlertDialog open={!!quoteToDelete} onOpenChange={(open) => !open && setQuoteToDelete(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete Quote?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This will permanently delete this quote revision. This action cannot be undone.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={confirmDelete} className="bg-red-600 hover:bg-red-700">Delete Permanently</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </Card>);
}
