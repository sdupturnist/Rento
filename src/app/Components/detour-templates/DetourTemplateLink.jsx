"use client";
import { useState } from "react";
import { DetourTemplateQuickViewDialog } from "@/app/Components/detour-templates/DetourTemplateQuickViewDialog";

/**
 * Self-contained "click to preview" trigger for a Detour Service template
 * reference — renders its children as a link-styled button that opens a
 * `DetourTemplateQuickViewDialog` for `templateId`, owning its own
 * open/close state so call sites don't need to wire up a dialog
 * themselves. Falls back to plain text when there's no `templateId` to
 * look up.
 */
export function DetourTemplateLink({ templateId, children, className }) {
    const [open, setOpen] = useState(false);

    if (!templateId) return <>{children}</>;

    return (
        <>
            <button
                type="button"
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
                className={className || "text-blue-600 dark:text-blue-400 hover:underline text-left"}
            >
                {children}
            </button>
            <DetourTemplateQuickViewDialog templateId={templateId} open={open} onOpenChange={setOpen} />
        </>
    );
}
