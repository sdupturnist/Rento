"use client";
import Link from "next/link";
import { format } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { Loader2, ExternalLink, Truck, User, Package, HardHat, Route } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/app/Components/ui/dialog";
import { Button } from "@/app/Components/ui/button";
import { Badge } from "@/app/Components/ui/badge";
import { FileList } from "@/app/Components/common/Overview";

const BLOCK_ICONS = { VEHICLE: Truck, OPERATOR: User, MATERIAL: Package, LABOUR: HardHat, DETOUR: Route };

function blockLabel(block) {
    if (block.vehicle) return `${block.vehicle.vehicleCode || "Vehicle"}${block.vehicle.regNo ? ` (${block.vehicle.regNo})` : ""}`;
    if (block.operator) return `${block.operator.name || "Operator"}${block.operator.operatorCode ? ` (${block.operator.operatorCode})` : ""}`;
    if (block.material) return block.material.name || "Material";
    if (block.labour) return block.labour.labourType || "Labour";
    if (block.detourTemplate) return block.detourTemplate.name || "Detour Service";
    return block.blockType;
}

function childLabel(child) {
    if (child.blockType === "VEHICLE") return child.vehicle ? `${child.vehicle.vehicleCode || "Vehicle"}${child.vehicle.regNo ? ` (${child.vehicle.regNo})` : ""}` : "Unassigned";
    if (child.blockType === "OPERATOR") return child.operator ? `${child.operator.name} (${child.operator.operatorCode})` : "Unassigned";
    if (child.blockType === "MATERIAL") return `${child.material?.name ?? "—"} (Qty: ${child.quantity ?? 0})`;
    if (child.blockType === "LABOUR") return `${child.labour?.labourType ?? "—"} (Qty: ${child.quantity ?? 0})`;
    return child.blockType;
}

/**
 * Read-only quick-look at an Assignment, opened from anywhere an Assignment is
 * referenced (e.g. Timesheets/Daily Time Logs lists) without navigating away.
 * Fetches the same `/api/assignments/[id]` the full detail page uses, but only
 * once the dialog is actually open. Mirrors the full detail page's Overview +
 * Blocks + Attachments tabs (minus edit actions and the Activity Log tab).
 */
export function AssignmentQuickViewDialog({ assignmentId, open, onOpenChange }) {
    const { data: assignment, isLoading, isError } = useQuery({
        queryKey: ["assignment-quick-view", assignmentId],
        queryFn: async () => {
            const res = await fetch(`/api/assignments/${assignmentId}`);
            if (!res.ok) throw new Error("Failed to load assignment");
            return res.json();
        },
        enabled: open && !!assignmentId,
    });

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-2xl lg:max-w-3xl max-h-[90vh] flex flex-col">
                <DialogHeader>
                    <DialogTitle>Assignment {assignment?.assignmentCode || ""}</DialogTitle>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto pr-1 space-y-5">
                    {isLoading && (
                        <div className="flex items-center justify-center py-10 text-muted-foreground">
                            <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
                        </div>
                    )}
                    {isError && (
                        <p className="text-sm text-red-600 py-6 text-center">Could not load this assignment.</p>
                    )}
                    {assignment && !isLoading && (
                        <>
                            <div className="flex items-center justify-between">
                                <Badge className={
                                    assignment.status === "ACTIVE" ? "bg-green-600 hover:bg-green-700"
                                        : assignment.status === "COMPLETED" ? "bg-blue-600 hover:bg-blue-700 text-white"
                                            : assignment.status === "DRAFT" ? "bg-slate-400"
                                                : "bg-gray-500"
                                }>
                                    {assignment.status}
                                </Badge>
                                <Badge variant="outline">{assignment.billingCycle}</Badge>
                            </div>

                            <div className="grid grid-cols-2 gap-3 text-sm">
                                <div>
                                    <div className="text-xs text-muted-foreground">Customer</div>
                                    <div className="font-medium">{assignment.isInternal ? "Internal" : (assignment.customer?.companyName || "-")}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Project</div>
                                    <div className="font-medium">{assignment.project?.name || "-"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Period</div>
                                    <div className="font-medium">
                                        {assignment.startDate ? format(new Date(assignment.startDate), "dd MMM yyyy") : "-"}
                                        {" – "}
                                        {assignment.endDate ? format(new Date(assignment.endDate), "dd MMM yyyy") : "-"}
                                    </div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Created At</div>
                                    <div className="font-medium">{assignment.createdAt ? format(new Date(assignment.createdAt), "dd MMM yyyy") : "-"}</div>
                                </div>
                            </div>

                            {assignment.blocks?.length > 0 && (
                                <div>
                                    <div className="text-xs text-muted-foreground mb-1.5">Blocks ({assignment.blocks.length})</div>
                                    <div className="space-y-2">
                                        {assignment.blocks.map((block, index) => {
                                            const Icon = BLOCK_ICONS[block.blockType] || Package;
                                            const isQtyBased = block.blockType === "MATERIAL" || block.blockType === "LABOUR";
                                            return (
                                                <div key={block.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-sm">
                                                    <div className="flex items-center justify-between mb-2">
                                                        <div className="flex items-center gap-2 font-medium">
                                                            <Icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                                                            Block #{index + 1} — {block.blockType}
                                                        </div>
                                                        {block.status && <Badge variant="secondary" className="text-[10px]">{block.status}</Badge>}
                                                    </div>
                                                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                                                        <div><span className="text-muted-foreground">Resource: </span>{blockLabel(block)}</div>
                                                        {isQtyBased && <div><span className="text-muted-foreground">Quantity: </span>{block.quantity ?? "—"}</div>}
                                                        {block.blockType !== "DETOUR" && !isQtyBased && block.withOperator && block.operator && (
                                                            <div><span className="text-muted-foreground">Operator: </span>{block.operator.name} ({block.operator.operatorCode})</div>
                                                        )}
                                                        <div><span className="text-muted-foreground">Start: </span>{format(new Date(block.startDate), "dd MMM yyyy")}</div>
                                                        <div><span className="text-muted-foreground">End: </span>{format(new Date(block.endDate), "dd MMM yyyy")}</div>
                                                        {block.billingCycle && block.billingCycle !== assignment.billingCycle && (
                                                            <div><span className="text-muted-foreground">Billing Override: </span>{block.billingCycle}</div>
                                                        )}
                                                        <div><span className="text-muted-foreground">Auto Time Logs: </span>{block.enableAutoTimeLogs ? "Enabled" : "Disabled"}</div>
                                                        {!!block.enableAutoTimeLogs && (
                                                            <div><span className="text-muted-foreground">Planned OT: </span>{block.plannedOvertimeHours || 0} hrs/day</div>
                                                        )}
                                                    </div>

                                                    {block.blockType === "DETOUR" && block.detourChildren?.length > 0 && (
                                                        <div className="mt-2 pl-3 border-l-2 border-orange-500/40 space-y-1.5">
                                                            <div className="text-[10px] font-semibold text-orange-800 dark:text-orange-400 uppercase tracking-wider">
                                                                Detour Resource Slots
                                                            </div>
                                                            {block.detourChildren.map((child, idx) => (
                                                                <div key={child.id} className="text-xs">
                                                                    <span className="text-muted-foreground">Slot #{idx + 1} ({child.blockType}): </span>
                                                                    {childLabel(child)}
                                                                </div>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {assignment.attachments?.length > 0 && (
                                <div>
                                    <div className="text-xs text-muted-foreground mb-1.5">Attachments ({assignment.attachments.length})</div>
                                    <FileList files={assignment.attachments} />
                                </div>
                            )}
                        </>
                    )}
                </div>

                <DialogFooter>
                    {assignment && (
                        <Button variant="outline" asChild>
                            <Link href={`/assignments/${assignment.id}`} onClick={() => onOpenChange(false)}>
                                <ExternalLink className="h-4 w-4 mr-2" /> View Full Assignment
                            </Link>
                        </Button>
                    )}
                    <Button onClick={() => onOpenChange(false)}>Close</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
