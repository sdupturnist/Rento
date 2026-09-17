"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Loader2, ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/app/Components/ui/dialog";
import { Button } from "@/app/Components/ui/button";
import { StatusBadge } from "@/app/Components/common/StatusBadge";

/**
 * Read-only quick-look at a Customer, opened from anywhere a Customer is
 * referenced (e.g. Assignments/Daily Time Logs/Timesheets/Invoices lists)
 * without navigating away. Fetches the same `/api/clients/[id]` the full
 * detail page uses, but only once the dialog is actually open.
 */
export function CustomerQuickViewDialog({ customerId, open, onOpenChange }) {
    const { data: customer, isLoading, isError } = useQuery({
        queryKey: ["customer-quick-view", customerId],
        queryFn: async () => {
            const res = await fetch(`/api/clients/${customerId}`);
            if (!res.ok) throw new Error("Failed to load customer");
            return res.json();
        },
        enabled: open && !!customerId,
    });

    const phone = customer?.phone
        ? `${customer.phoneCountryCode ? (customer.phoneCountryCode.startsWith("+") ? "" : "+") + customer.phoneCountryCode + " " : ""}${customer.phone}`
        : null;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-lg max-h-[90vh] flex flex-col">
                <DialogHeader>
                    <DialogTitle>{customer?.companyName || "Customer"}</DialogTitle>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto pr-1 space-y-5">
                    {isLoading && (
                        <div className="flex items-center justify-center py-10 text-muted-foreground">
                            <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
                        </div>
                    )}
                    {isError && (
                        <p className="text-sm text-red-600 py-6 text-center">Could not load this customer.</p>
                    )}
                    {customer && !isLoading && (
                        <>
                            <div className="flex items-center justify-between">
                                <span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">{customer.customerCode || "-"}</span>
                                {customer.status && <StatusBadge status={customer.status} />}
                            </div>

                            <div className="grid grid-cols-2 gap-3 text-sm">
                                <div className="col-span-2">
                                    <div className="text-xs text-muted-foreground">Address</div>
                                    <div className="font-medium">{customer.address || "N/A"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Email</div>
                                    <div className="font-medium">{customer.email || "N/A"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Phone</div>
                                    <div className="font-medium">{phone || "N/A"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Website</div>
                                    <div className="font-medium">{customer.website || "N/A"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">TRN Number</div>
                                    <div className="font-medium">{customer.trn || "N/A"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Total Projects</div>
                                    <div className="font-medium">{customer.projects?.length ?? 0}</div>
                                </div>
                            </div>
                        </>
                    )}
                </div>

                <DialogFooter>
                    {customer && (
                        <Button variant="outline" asChild>
                            <Link href={`/customers/${customer.id}`} onClick={() => onOpenChange(false)}>
                                <ExternalLink className="h-4 w-4 mr-2" /> View Full Customer
                            </Link>
                        </Button>
                    )}
                    <Button onClick={() => onOpenChange(false)}>Close</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
