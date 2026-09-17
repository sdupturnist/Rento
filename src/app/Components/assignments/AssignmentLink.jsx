"use client";
import { useState } from "react";
import { AssignmentQuickViewDialog } from "@/app/Components/assignments/AssignmentQuickViewDialog";

/**
 * Self-contained "click to preview" trigger for an Assignment reference —
 * renders its children as a link-styled button that opens an
 * `AssignmentQuickViewDialog` for `assignmentId`, owning its own open/close
 * state so call sites don't need to wire up a dialog themselves. Pass
 * `hideBlocks` to show just the assignment's own overview (customer,
 * project, period, billing) without its deployment-block list — used where
 * a block picker right below already covers block-level detail. Falls back
 * to plain text when there's no `assignmentId` to look up.
 */
export function AssignmentLink({ assignmentId, hideBlocks = false, children, className }) {
    const [open, setOpen] = useState(false);

    if (!assignmentId) return <>{children}</>;

    return (
        <>
            <button
                type="button"
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
                className={className || "text-blue-600 dark:text-blue-400 hover:underline text-left"}
            >
                {children}
            </button>
            <AssignmentQuickViewDialog assignmentId={assignmentId} open={open} onOpenChange={setOpen} hideBlocks={hideBlocks} />
        </>
    );
}
