"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Loader2, ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/app/Components/ui/dialog";
import { Button } from "@/app/Components/ui/button";
import { StatusBadge } from "@/app/Components/common/StatusBadge";

/**
 * Read-only quick-look at a Material, opened from anywhere a Material is
 * referenced (e.g. an Assignment block's Material picker) without
 * navigating away. Fetches the same `/api/materials/[id]` the full detail
 * page uses, but only once the dialog is actually open.
 */
export function MaterialQuickViewDialog({ materialId, open, onOpenChange }) {
    const { data: material, isLoading, isError } = useQuery({
        queryKey: ["material-quick-view", materialId],
        queryFn: async () => {
            const res = await fetch(`/api/materials/${materialId}`);
            if (!res.ok) throw new Error("Failed to load material");
            return res.json();
        },
        enabled: open && !!materialId,
    });

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-md max-h-[90vh] flex flex-col">
                <DialogHeader>
                    <DialogTitle>{material?.name || "Material"}</DialogTitle>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto pr-1 space-y-4">
                    {isLoading && (
                        <div className="flex items-center justify-center py-10 text-muted-foreground">
                            <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
                        </div>
                    )}
                    {isError && (
                        <p className="text-sm text-red-600 py-6 text-center">Could not load this material.</p>
                    )}
                    {material && !isLoading && (
                        <>
                            <div className="flex items-center justify-between">
                                <span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">{material.materialCode || "-"}</span>
                                {material.status && <StatusBadge status={material.status} />}
                            </div>

                            <div className="grid grid-cols-2 gap-3 text-sm">
                                <div>
                                    <div className="text-xs text-muted-foreground">Total Quantity</div>
                                    <div className="font-medium">{material.totalQuantity}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Cost / Day</div>
                                    <div className="font-medium">{material.costPerDay}</div>
                                </div>
                            </div>

                            {material.remarks && (
                                <div>
                                    <div className="text-xs text-muted-foreground mb-1">Remarks</div>
                                    <p className="text-sm whitespace-pre-wrap">{material.remarks}</p>
                                </div>
                            )}
                        </>
                    )}
                </div>

                <DialogFooter>
                    {material && (
                        <Button variant="outline" asChild>
                            <Link href={`/materials/${material.id}`} onClick={() => onOpenChange(false)}>
                                <ExternalLink className="h-4 w-4 mr-2" /> View Full Material
                            </Link>
                        </Button>
                    )}
                    <Button onClick={() => onOpenChange(false)}>Close</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
