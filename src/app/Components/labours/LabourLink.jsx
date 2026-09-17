"use client";
import { useState } from "react";
import { LabourQuickViewDialog } from "@/app/Components/labours/LabourQuickViewDialog";

/**
 * Self-contained "click to preview" trigger for a Labour type reference —
 * renders its children as a link-styled button that opens a
 * `LabourQuickViewDialog` for `labourId`, owning its own open/close state
 * so call sites don't need to wire up a dialog themselves. Falls back to
 * plain text when there's no `labourId` to look up.
 */
export function LabourLink({ labourId, children, className }) {
    const [open, setOpen] = useState(false);

    if (!labourId) return <>{children}</>;

    return (
        <>
            <button
                type="button"
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
                className={className || "text-blue-600 dark:text-blue-400 hover:underline text-left"}
            >
                {children}
            </button>
            <LabourQuickViewDialog labourId={labourId} open={open} onOpenChange={setOpen} />
        </>
    );
}
