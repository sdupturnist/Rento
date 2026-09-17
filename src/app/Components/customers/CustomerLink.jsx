"use client";
import { useState } from "react";
import { CustomerQuickViewDialog } from "@/app/Components/customers/CustomerQuickViewDialog";

/**
 * Self-contained "click to preview" trigger for a Customer reference —
 * renders its children as a link-styled button that opens a
 * `CustomerQuickViewDialog` for `customerId`, owning its own open/close
 * state so call sites don't need to wire up a dialog themselves. Falls back
 * to plain text when there's no `customerId` to look up.
 */
export function CustomerLink({ customerId, children, className }) {
    const [open, setOpen] = useState(false);

    if (!customerId) return <>{children}</>;

    return (
        <>
            <button
                type="button"
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
                className={className || "text-blue-600 dark:text-blue-400 hover:underline text-left"}
            >
                {children}
            </button>
            <CustomerQuickViewDialog customerId={customerId} open={open} onOpenChange={setOpen} />
        </>
    );
}
