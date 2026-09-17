"use client";
import { useState } from "react";
import { OperatorQuickViewDialog } from "@/app/Components/operators/OperatorQuickViewDialog";

/**
 * Self-contained "click to preview" trigger for an Operator reference —
 * renders its children as a link-styled button that opens an
 * `OperatorQuickViewDialog` for `operatorId`, owning its own open/close
 * state so call sites don't need to wire up a dialog themselves. Falls back
 * to plain text when there's no `operatorId` to look up.
 */
export function OperatorLink({ operatorId, children, className }) {
    const [open, setOpen] = useState(false);

    if (!operatorId) return <>{children}</>;

    return (
        <>
            <button
                type="button"
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
                className={className || "text-blue-600 dark:text-blue-400 hover:underline text-left"}
            >
                {children}
            </button>
            <OperatorQuickViewDialog operatorId={operatorId} open={open} onOpenChange={setOpen} />
        </>
    );
}
