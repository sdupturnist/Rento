"use client";
import { useState } from "react";
import { ProjectQuickViewDialog } from "@/app/Components/projects/ProjectQuickViewDialog";

/**
 * Self-contained "click to preview" trigger for a Project reference — renders
 * its children as a link-styled button that opens a `ProjectQuickViewDialog`
 * for `projectId`, owning its own open/close state so call sites don't need
 * to wire up a dialog themselves. Falls back to plain text when there's no
 * `projectId` to look up.
 */
export function ProjectLink({ projectId, children, className }) {
    const [open, setOpen] = useState(false);

    if (!projectId) return <>{children}</>;

    return (
        <>
            <button
                type="button"
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
                className={className || "text-blue-600 dark:text-blue-400 hover:underline text-left"}
            >
                {children}
            </button>
            <ProjectQuickViewDialog projectId={projectId} open={open} onOpenChange={setOpen} />
        </>
    );
}
