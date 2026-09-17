"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Loader2, ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/app/Components/ui/dialog";
import { Button } from "@/app/Components/ui/button";
import { Badge } from "@/app/Components/ui/badge";
import { StatusBadge } from "@/app/Components/common/StatusBadge";

/**
 * Read-only quick-look at a Vehicle, opened from anywhere a Vehicle is
 * referenced (e.g. an Assignment block's Vehicle picker) without navigating
 * away. Fetches the same `/api/vehicles/[id]` the full detail page uses, but
 * only once the dialog is actually open.
 */
export function VehicleQuickViewDialog({ vehicleId, open, onOpenChange }) {
    const { data: vehicle, isLoading, isError } = useQuery({
        queryKey: ["vehicle-quick-view", vehicleId],
        queryFn: async () => {
            const res = await fetch(`/api/vehicles/${vehicleId}`);
            if (!res.ok) throw new Error("Failed to load vehicle");
            return res.json();
        },
        enabled: open && !!vehicleId,
    });

    const brandModel = [vehicle?.brand?.name, vehicle?.model?.name].filter(Boolean).join(" ");

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-md max-h-[90vh] flex flex-col">
                <DialogHeader>
                    <DialogTitle>{vehicle?.vehicleCode || "Vehicle"}</DialogTitle>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto pr-1 space-y-4">
                    {isLoading && (
                        <div className="flex items-center justify-center py-10 text-muted-foreground">
                            <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
                        </div>
                    )}
                    {isError && (
                        <p className="text-sm text-red-600 py-6 text-center">Could not load this vehicle.</p>
                    )}
                    {vehicle && !isLoading && (
                        <>
                            <div className="flex items-center justify-between">
                                <span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">{vehicle.regNo || "No Reg No"}</span>
                                {vehicle.status && <StatusBadge status={vehicle.status} />}
                            </div>

                            <div className="grid grid-cols-2 gap-3 text-sm">
                                <div>
                                    <div className="text-xs text-muted-foreground">Type</div>
                                    <div className="font-medium">{vehicle.vehicleType?.name || "-"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Brand / Model</div>
                                    <div className="font-medium">{brandModel || "-"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Ownership</div>
                                    <div className="font-medium"><Badge variant="outline">{vehicle.ownership}</Badge></div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Base Rent</div>
                                    <div className="font-medium">{vehicle.baseRentAmount != null ? `${vehicle.baseRentAmount} / ${vehicle.baseRentType}` : "-"}</div>
                                </div>
                                {vehicle.fuelType && (
                                    <div>
                                        <div className="text-xs text-muted-foreground">Fuel Type</div>
                                        <div className="font-medium">{vehicle.fuelType}</div>
                                    </div>
                                )}
                                {vehicle.capacity != null && (
                                    <div>
                                        <div className="text-xs text-muted-foreground">Capacity</div>
                                        <div className="font-medium">{vehicle.capacity}</div>
                                    </div>
                                )}
                            </div>
                        </>
                    )}
                </div>

                <DialogFooter>
                    {vehicle && (
                        <Button variant="outline" asChild>
                            <Link href={`/vehicles/${vehicle.id}`} onClick={() => onOpenChange(false)}>
                                <ExternalLink className="h-4 w-4 mr-2" /> View Full Vehicle
                            </Link>
                        </Button>
                    )}
                    <Button onClick={() => onOpenChange(false)}>Close</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
