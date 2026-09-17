"use client";
import { useState } from "react";
import { VehicleQuickViewDialog } from "@/app/Components/vehicles/VehicleQuickViewDialog";

/**
 * Self-contained "click to preview" trigger for a Vehicle reference —
 * renders its children as a link-styled button that opens a
 * `VehicleQuickViewDialog` for `vehicleId`, owning its own open/close state
 * so call sites don't need to wire up a dialog themselves. Falls back to
 * plain text when there's no `vehicleId` to look up.
 */
export function VehicleLink({ vehicleId, children, className }) {
    const [open, setOpen] = useState(false);

    if (!vehicleId) return <>{children}</>;

    return (
        <>
            <button
                type="button"
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
                className={className || "text-blue-600 dark:text-blue-400 hover:underline text-left"}
            >
                {children}
            </button>
            <VehicleQuickViewDialog vehicleId={vehicleId} open={open} onOpenChange={setOpen} />
        </>
    );
}
