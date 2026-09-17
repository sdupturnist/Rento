"use client";
import { useState } from "react";
import { TimesheetQuickViewDialog } from "@/app/Components/timesheets/TimesheetQuickViewDialog";

/**
 * Self-contained "click to preview" trigger for a Timesheet reference —
 * renders its children as a link-styled button that opens a
 * `TimesheetQuickViewDialog` for `timesheetId`, owning its own open/close
 * state so call sites don't need to wire up a dialog themselves. Falls back
 * to plain text when there's no `timesheetId` to look up.
 */
export function TimesheetLink({ timesheetId, children, className }) {
    const [open, setOpen] = useState(false);

    if (!timesheetId) return <>{children}</>;

    return (
        <>
            <button
                type="button"
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
                className={className || "text-blue-600 dark:text-blue-400 hover:underline text-left"}
            >
                {children}
            </button>
            <TimesheetQuickViewDialog timesheetId={timesheetId} open={open} onOpenChange={setOpen} />
        </>
    );
}
