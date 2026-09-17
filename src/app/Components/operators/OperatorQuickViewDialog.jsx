"use client";
import Link from "next/link";
import { format } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { Loader2, ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/app/Components/ui/dialog";
import { Button } from "@/app/Components/ui/button";
import { StatusBadge } from "@/app/Components/common/StatusBadge";

/**
 * Read-only quick-look at an Operator, opened from anywhere an Operator is
 * referenced (e.g. an Assignment block's Operator picker) without
 * navigating away. Fetches the same `/api/operators/[id]` the full detail
 * page uses, but only once the dialog is actually open.
 */
export function OperatorQuickViewDialog({ operatorId, open, onOpenChange }) {
    const { data: operator, isLoading, isError } = useQuery({
        queryKey: ["operator-quick-view", operatorId],
        queryFn: async () => {
            const res = await fetch(`/api/operators/${operatorId}`);
            if (!res.ok) throw new Error("Failed to load operator");
            return res.json();
        },
        enabled: open && !!operatorId,
    });

    const phone = operator?.phoneNumber
        ? `${operator.phoneCountryCode ? (operator.phoneCountryCode.startsWith("+") ? "" : "+") + operator.phoneCountryCode + " " : ""}${operator.phoneNumber}`
        : null;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-md max-h-[90vh] flex flex-col">
                <DialogHeader>
                    <DialogTitle>{operator?.name || "Operator"}</DialogTitle>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto pr-1 space-y-4">
                    {isLoading && (
                        <div className="flex items-center justify-center py-10 text-muted-foreground">
                            <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
                        </div>
                    )}
                    {isError && (
                        <p className="text-sm text-red-600 py-6 text-center">Could not load this operator.</p>
                    )}
                    {operator && !isLoading && (
                        <>
                            <div className="flex items-center justify-between">
                                <span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">{operator.operatorCode || "-"}</span>
                                {operator.status && <StatusBadge status={operator.status} />}
                            </div>

                            <div className="grid grid-cols-2 gap-3 text-sm">
                                <div>
                                    <div className="text-xs text-muted-foreground">Nationality</div>
                                    <div className="font-medium">{operator.nationality?.name || "-"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Phone</div>
                                    <div className="font-medium">{phone || "-"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">License Type</div>
                                    <div className="font-medium">{operator.licenseType?.name || "-"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">License Expiry</div>
                                    <div className="font-medium">{operator.licenseExpiry ? format(new Date(operator.licenseExpiry), "dd MMM yyyy") : "-"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Hourly Rate</div>
                                    <div className="font-medium">{operator.hourlyRate != null ? operator.hourlyRate : "-"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Experience</div>
                                    <div className="font-medium">{operator.experienceYears != null ? `${operator.experienceYears} yrs` : "-"}</div>
                                </div>
                            </div>
                        </>
                    )}
                </div>

                <DialogFooter>
                    {operator && (
                        <Button variant="outline" asChild>
                            <Link href={`/operators/${operator.id}`} onClick={() => onOpenChange(false)}>
                                <ExternalLink className="h-4 w-4 mr-2" /> View Full Operator
                            </Link>
                        </Button>
                    )}
                    <Button onClick={() => onOpenChange(false)}>Close</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
