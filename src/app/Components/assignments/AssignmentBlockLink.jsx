"use client";
import { useState } from "react";
import { AssignmentBlockQuickViewDialog } from "@/app/Components/assignments/AssignmentBlockQuickViewDialog";

/**
 * Self-contained "click to preview" trigger for a single Assignment
 * deployment block — unlike CustomerLink/ProjectLink this doesn't fetch by
 * id (a block has no standalone detail route); it renders straight from a
 * `block` object that's already loaded client-side (e.g. picked from a
 * Daily Time Log form's block dropdown), owning its own dialog open state.
 * Falls back to plain text when there's no `block` to show.
 */
export function AssignmentBlockLink({ block, label, children, className }) {
    const [open, setOpen] = useState(false);

    if (!block) return <>{children ?? label}</>;

    return (
        <>
            <button
                type="button"
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
                className={className || "text-blue-600 dark:text-blue-400 hover:underline text-left"}
            >
                {children ?? label}
            </button>
            <AssignmentBlockQuickViewDialog block={block} label={label} open={open} onOpenChange={setOpen} />
        </>
    );
}
