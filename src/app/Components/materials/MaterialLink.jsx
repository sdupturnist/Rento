"use client";
import { useState } from "react";
import { MaterialQuickViewDialog } from "@/app/Components/materials/MaterialQuickViewDialog";

/**
 * Self-contained "click to preview" trigger for a Material reference —
 * renders its children as a link-styled button that opens a
 * `MaterialQuickViewDialog` for `materialId`, owning its own open/close
 * state so call sites don't need to wire up a dialog themselves. Falls back
 * to plain text when there's no `materialId` to look up.
 */
export function MaterialLink({ materialId, children, className }) {
    const [open, setOpen] = useState(false);

    if (!materialId) return <>{children}</>;

    return (
        <>
            <button
                type="button"
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
                className={className || "text-blue-600 dark:text-blue-400 hover:underline text-left"}
            >
                {children}
            </button>
            <MaterialQuickViewDialog materialId={materialId} open={open} onOpenChange={setOpen} />
        </>
    );
}
