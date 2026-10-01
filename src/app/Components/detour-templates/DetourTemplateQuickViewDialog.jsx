"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Loader2, ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/app/Components/ui/dialog";
import { Button } from "@/app/Components/ui/button";
import { Badge } from "@/app/Components/ui/badge";
import { StatusBadge } from "@/app/Components/common/StatusBadge";

/**
 * Read-only quick-look at a Detour Service template, opened from anywhere
 * one is referenced (e.g. an Assignment DETOUR block's template picker)
 * without navigating away. Fetches the same `/api/detour-templates/[id]`
 * the full detail page uses, but only once the dialog is actually open.
 */
export function DetourTemplateQuickViewDialog({ templateId, open, onOpenChange }) {
    const { data: template, isLoading, isError } = useQuery({
        queryKey: ["detour-template-quick-view", templateId],
        queryFn: async () => {
            const res = await fetch(`/api/detour-templates/${templateId}`);
            if (!res.ok) throw new Error("Failed to load detour service");
            return res.json();
        },
        enabled: open && !!templateId,
    });

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-md max-h-[90vh] flex flex-col">
                <DialogHeader>
                    <DialogTitle>{template?.name || "Detour Service"}</DialogTitle>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto pr-1 space-y-4">
                    {isLoading && (
                        <div className="flex items-center justify-center py-10 text-muted-foreground">
                            <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
                        </div>
                    )}
                    {isError && (
                        <p className="text-sm text-red-600 py-6 text-center">Could not load this detour service.</p>
                    )}
                    {template && !isLoading && (
                        <>
                            <div className="flex items-center justify-between">
                                <span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">{template.templateCode || "-"}</span>
                                {template.status && <StatusBadge status={template.status} />}
                            </div>

                            <div className="grid grid-cols-2 gap-3 text-sm">
                                <div>
                                    <div className="text-xs text-muted-foreground">Vehicles</div>
                                    <div className="font-medium">{template.vehicleCount ?? 0}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Operators</div>
                                    <div className="font-medium">{template.operatorCount ?? 0}</div>
                                </div>
                                {Number(template.labourCount) > 0 && (
                                    <div>
                                        <div className="text-xs text-muted-foreground">Labourers</div>
                                        <div className="font-medium">{template.labourCount}</div>
                                    </div>
                                )}
                                <div>
                                    <div className="text-xs text-muted-foreground">Bundle Billing</div>
                                    <div className="font-medium">
                                        {template.bundleCostEnabled ? (
                                            <Badge variant="outline">{template.bundleCostPerDay}/day</Badge>
                                        ) : "Disabled"}
                                    </div>
                                </div>
                            </div>

                            {template.requirements?.length > 0 && (
                                <div>
                                    <div className="text-xs text-muted-foreground mb-1.5">Material / Labour Requirements ({template.requirements.length})</div>
                                    <div className="space-y-1">
                                        {template.requirements.map((r) => (
                                            <div key={r.id} className="text-xs flex items-center justify-between border border-border rounded-md px-2 py-1">
                                                <span>{r.resourceName || `${r.resourceType} #${r.resourceId}`}</span>
                                                <span className="text-muted-foreground">Qty: {r.quantity}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {template.remarks && (
                                <div>
                                    <div className="text-xs text-muted-foreground mb-1">Remarks</div>
                                    <p className="text-sm whitespace-pre-wrap">{template.remarks}</p>
                                </div>
                            )}
                        </>
                    )}
                </div>

                <DialogFooter>
                    {template && (
                        <Button variant="outline" asChild>
                            <Link href={`/detour-services/${template.id}`} onClick={() => onOpenChange(false)}>
                                <ExternalLink className="h-4 w-4 mr-2" /> View Full Detour Service
                            </Link>
                        </Button>
                    )}
                    <Button onClick={() => onOpenChange(false)}>Close</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
