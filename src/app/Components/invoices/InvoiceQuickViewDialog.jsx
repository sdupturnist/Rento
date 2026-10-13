"use client";
import Link from "next/link";
import { format } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { Loader2, ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/app/Components/ui/dialog";
import { Button } from "@/app/Components/ui/button";
import { StatusBadge } from "@/app/Components/common/StatusBadge";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { useSettings } from "@/app/Components/providers/SettingsProvider";
import { CustomerLink } from "@/app/Components/customers/CustomerLink";
import { ProjectLink } from "@/app/Components/projects/ProjectLink";

const fmtMoney = (n) => new Intl.NumberFormat("en-AE", { minimumFractionDigits: 2 }).format(Number(n) || 0);
const fmtDate = (d) => (d ? format(new Date(d), "dd MMM yyyy") : "—");

function Field({ label, children }) {
    return (
        <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-sm font-medium text-foreground break-words">{children}</dd>
        </div>
    );
}

/**
 * Read-only quick-look at an Invoice, opened from the Timesheets list's Invoiced
 * status so the user can see which invoice a timesheet was billed on without
 * leaving the page. Fetches `/api/invoices/[id]` only once opened.
 */
export function InvoiceQuickViewDialog({ invoiceId, open, onOpenChange }) {
    const { currencySymbol } = useSettings();
    const { data: invoice, isLoading, isError } = useQuery({
        queryKey: ["invoice-quick-view", invoiceId],
        queryFn: async () => {
            const res = await fetch(`/api/invoices/${invoiceId}`);
            if (!res.ok) throw new Error("Failed to load invoice");
            return res.json();
        },
        enabled: open && !!invoiceId,
    });

    const timesheets = invoice?.timesheets || [];

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2.5">
                        <span className="font-mono">{invoice?.invoiceNumber || "Invoice"}</span>
                        {invoice && <StatusBadge status={invoice.status} />}
                    </DialogTitle>
                    <DialogDescription>Invoice this timesheet was billed on.</DialogDescription>
                </DialogHeader>

                {isLoading && (
                    <div className="flex items-center justify-center py-10 text-muted-foreground">
                        <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
                    </div>
                )}
                {isError && <p className="text-sm text-red-600 py-6 text-center">Could not load this invoice.</p>}

                {invoice && !isLoading && (
                    <div className="space-y-4">
                        <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-4 py-3">
                            <span className="text-sm text-muted-foreground">Total amount</span>
                            <span className="text-xl font-bold text-foreground flex items-center gap-1">
                                <CurrencySymbol symbol={currencySymbol} />
                                {fmtMoney(invoice.totalAmount)}
                            </span>
                        </div>

                        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                            <Field label="Customer">
                                {invoice.customer
                                    ? <CustomerLink customerId={invoice.customerId} className="hover:underline text-left">{invoice.customer.companyName}</CustomerLink>
                                    : <span className="italic text-muted-foreground">Internal</span>}
                            </Field>
                            <Field label="Project">
                                {invoice.project
                                    ? <ProjectLink projectId={invoice.projectId} className="hover:underline text-left">{invoice.project.name}</ProjectLink>
                                    : "—"}
                            </Field>
                            <Field label="Invoice date">{fmtDate(invoice.date)}</Field>
                            <Field label="Due date">{fmtDate(invoice.dueDate)}</Field>
                            {invoice.sentAt && <Field label="Sent">{fmtDate(invoice.sentAt)}</Field>}
                            {invoice.lpoNumber && <Field label="LPO number">{invoice.lpoNumber}</Field>}
                        </dl>

                        {timesheets.length > 1 && (
                            <div>
                                <div className="text-xs text-muted-foreground mb-1.5">Timesheets on this invoice</div>
                                <div className="flex flex-wrap gap-1.5">
                                    {timesheets.map((t) => (
                                        <Link key={t.id} href={`/timesheets/${t.id}`} className="rounded-md border border-border bg-muted/40 px-2 py-0.5 font-mono text-xs hover:bg-muted">
                                            {t.timesheetCode}
                                        </Link>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                )}

                <DialogFooter>
                    <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
                    {invoiceId && (
                        <Button asChild>
                            <Link href={`/invoices/${invoiceId}`}>
                                Open invoice <ExternalLink className="h-4 w-4" />
                            </Link>
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
