"use client";
import { format } from "date-fns";
import { Truck, User, Package, HardHat, Route, Clock } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/app/Components/ui/dialog";
import { Button } from "@/app/Components/ui/button";
import { Badge } from "@/app/Components/ui/badge";
import { computeShiftStartAt, formatShiftLabel } from "@/app/lib/shift-utils";

const BLOCK_ICONS = { VEHICLE: Truck, OPERATOR: User, MATERIAL: Package, LABOUR: HardHat, DETOUR: Route };

/**
 * Read-only quick-look at a single Assignment deployment block (or detour
 * child slot) — used where a block is already loaded client-side (e.g. the
 * Daily Time Log form's Assignment/Block pickers), so it renders straight
 * from the `block` prop instead of fetching. Deliberately scoped to just
 * that one block, not the whole assignment's block list.
 */
export function AssignmentBlockQuickViewDialog({ block, label, open, onOpenChange }) {
    const blockType = block?.blockType || "VEHICLE";
    const Icon = BLOCK_ICONS[blockType] || Package;
    const isQtyBased = blockType === "MATERIAL" || blockType === "LABOUR";

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-md max-h-[90vh] flex flex-col">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <Icon className="h-4 w-4 text-muted-foreground shrink-0" />
                        {blockType} Block
                    </DialogTitle>
                </DialogHeader>

                {block && (
                    <div className="flex-1 overflow-y-auto pr-1 space-y-4">
                        <div className="flex items-center justify-between">
                            <Badge variant="outline">{blockType}</Badge>
                            {block.status && <Badge variant="secondary">{block.status}</Badge>}
                        </div>

                        <div className="grid grid-cols-2 gap-3 text-sm">
                            <div className="col-span-2">
                                <div className="text-xs text-muted-foreground">Resource</div>
                                <div className="font-medium break-words">{label || "—"}</div>
                            </div>
                            {isQtyBased && (
                                <div>
                                    <div className="text-xs text-muted-foreground">Quantity</div>
                                    <div className="font-medium">{block.quantity ?? "—"}</div>
                                </div>
                            )}
                            {!isQtyBased && blockType !== "DETOUR" && block.withOperator && block.operator && (
                                <div>
                                    <div className="text-xs text-muted-foreground">Operator</div>
                                    <div className="font-medium">{block.operator.name} ({block.operator.operatorCode})</div>
                                </div>
                            )}
                            {block.startDate && (
                                <div>
                                    <div className="text-xs text-muted-foreground">Start</div>
                                    <div className="font-medium">{format(new Date(block.startDate), "dd MMM yyyy")}</div>
                                </div>
                            )}
                            {block.endDate && (
                                <div>
                                    <div className="text-xs text-muted-foreground">End</div>
                                    <div className="font-medium">{format(new Date(block.endDate), "dd MMM yyyy")}</div>
                                </div>
                            )}
                            {block.billingCycle && (
                                <div>
                                    <div className="text-xs text-muted-foreground">Billing Override</div>
                                    <div className="font-medium"><Badge variant="outline">{block.billingCycle}</Badge></div>
                                </div>
                            )}
                            <div>
                                <div className="text-xs text-muted-foreground">Auto Time Logs</div>
                                <div className="font-medium">{block.enableAutoTimeLogs ? "Enabled" : "Disabled"}</div>
                            </div>
                            {!!block.enableAutoTimeLogs && !!block.plannedOvertimeHours && (
                                <div>
                                    <div className="text-xs text-muted-foreground">Planned OT</div>
                                    <div className="font-medium">{block.plannedOvertimeHours} hrs/day</div>
                                </div>
                            )}
                            {block.isTimedShift && block.shiftStartTime && (
                                <div className="col-span-2">
                                    <div className="text-xs text-muted-foreground">Shift</div>
                                    <div className="font-medium inline-flex items-center gap-1.5">
                                        <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                                        {formatShiftLabel(computeShiftStartAt("2000-01-01", block.shiftStartTime), block.shiftDurationHours || 0)}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                <DialogFooter>
                    <Button onClick={() => onOpenChange(false)}>Close</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
