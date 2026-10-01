"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Loader2, ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/app/Components/ui/dialog";
import { Button } from "@/app/Components/ui/button";
import { StatusBadge } from "@/app/Components/common/StatusBadge";

/**
 * Read-only quick-look at a Labour type, opened from anywhere a Labour
 * type is referenced (e.g. an Assignment block's Labour picker) without
 * navigating away. Fetches the same `/api/labours/[id]` the full detail
 * page uses, but only once the dialog is actually open.
 */
export function LabourQuickViewDialog({ labourId, open, onOpenChange }) {
    const { data: labour, isLoading, isError } = useQuery({
        queryKey: ["labour-quick-view", labourId],
        queryFn: async () => {
            const res = await fetch(`/api/labours/${labourId}`);
            if (!res.ok) throw new Error("Failed to load labour type");
            return res.json();
        },
        enabled: open && !!labourId,
    });

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-md max-h-[90vh] flex flex-col">
                <DialogHeader>
                    <DialogTitle>{labour?.labourType || "Labour"}</DialogTitle>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto pr-1 space-y-4">
                    {isLoading && (
                        <div className="flex items-center justify-center py-10 text-muted-foreground">
                            <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
                        </div>
                    )}
                    {isError && (
                        <p className="text-sm text-red-600 py-6 text-center">Could not load this labour type.</p>
                    )}
                    {labour && !isLoading && (
                        <>
                            <div className="flex items-center justify-between">
                                <span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">{labour.labourCode || "-"}</span>
                                {labour.status && <StatusBadge status={labour.status} />}
                            </div>

                            {labour.labourMode === "PERSON" ? (
                                <div className="grid grid-cols-2 gap-3 text-sm">
                                    <div>
                                        <div className="text-xs text-muted-foreground">Nationality</div>
                                        <div className="font-medium">{labour.nationality?.name || "-"}</div>
                                    </div>
                                    <div>
                                        <div className="text-xs text-muted-foreground">Phone</div>
                                        <div className="font-medium">
                                            {labour.phoneNumber ? `${labour.phoneCountryCode || ""} ${labour.phoneNumber}`.trim() : "-"}
                                        </div>
                                    </div>
                                    <div>
                                        <div className="text-xs text-muted-foreground">Hourly Rate</div>
                                        <div className="font-medium">{Number(labour.hourlyRate || 0).toFixed(2)}</div>
                                    </div>
                                </div>
                            ) : (
                                <div className="grid grid-cols-2 gap-3 text-sm">
                                    <div>
                                        <div className="text-xs text-muted-foreground">Total Quantity</div>
                                        <div className="font-medium">{labour.totalQuantity}</div>
                                    </div>
                                    <div>
                                        <div className="text-xs text-muted-foreground">Cost / Day</div>
                                        <div className="font-medium">{labour.costPerDay}</div>
                                    </div>
                                </div>
                            )}

                            {labour.remarks && (
                                <div>
                                    <div className="text-xs text-muted-foreground mb-1">Remarks</div>
                                    <p className="text-sm whitespace-pre-wrap">{labour.remarks}</p>
                                </div>
                            )}
                        </>
                    )}
                </div>

                <DialogFooter>
                    {labour && (
                        <Button variant="outline" asChild>
                            <Link href={`/labours/${labour.id}`} onClick={() => onOpenChange(false)}>
                                <ExternalLink className="h-4 w-4 mr-2" /> View Full Labour Type
                            </Link>
                        </Button>
                    )}
                    <Button onClick={() => onOpenChange(false)}>Close</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
