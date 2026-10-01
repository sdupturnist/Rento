"use client";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/app/Components/ui/input";
import { Textarea } from "@/app/Components/ui/textarea";
import { Switch } from "@/app/Components/ui/switch";
import { Badge } from "@/app/Components/ui/badge";
import { Button } from "@/app/Components/ui/button";
import { Label } from "@/app/Components/ui/label";
import { cn } from "@/app/lib/utils";
import { toLocalDateStr } from "@/app/lib/date-utils";
import { isValidShiftTimeString } from "@/app/lib/shift-utils";
import { AssignmentBlockLink } from "@/app/Components/assignments/AssignmentBlockLink";
import { AssignmentLink } from "@/app/Components/assignments/AssignmentLink";

// Mirrors the per-block defaulting logic in TimeLogForm's single-entry mode —
// a row should look sensible before the user touches it.
function buildRow(block, fullDayHours) {
    const raw = block.raw || {};
    // Person-mode labour is hours-based like an operator (mode comes from the labour row).
    const isPersonLabour = block.blockType === "LABOUR" && raw.labour?.labourMode === "PERSON";
    const isQtyBased = block.blockType === "MATERIAL" || (block.blockType === "LABOUR" && !isPersonLabour);
    if (isQtyBased) {
        return {
            blockId: block.id,
            blockType: block.blockType,
            label: block.label,
            raw,
            isQtyBased,
            quantity: raw.quantity || 1,
            workedHours: 0,
            isTimedShift: false,
            shiftStartTime: null,
            status: "idle",
            errorMessage: null,
            errorConflict: null,
        };
    }
    const workedHours = raw.isTimedShift
        ? Number(raw.shiftDurationHours || 0)
        : (raw.defaultHours || (fullDayHours + Number(raw.plannedOvertimeHours || 0)));
    return {
        blockId: block.id,
        blockType: block.blockType,
        label: block.label,
        raw,
        isQtyBased,
        quantity: 1,
        workedHours,
        isTimedShift: !!raw.isTimedShift,
        shiftStartTime: raw.shiftStartTime ? String(raw.shiftStartTime).slice(0, 5) : null,
        status: "idle",
        errorMessage: null,
        errorConflict: null,
    };
}

export const BulkTimeLogEntry = forwardRef(function BulkTimeLogEntry(
    { date, assignmentId, availableBlocks, isWeekend, isHoliday, fullDayHours, onSubmittingChange, onDone },
    ref
) {
    const queryClient = useQueryClient();
    const dateStr = date ? toLocalDateStr(date) : null;

    const { data: existingLogs, isFetching: loadingExisting } = useQuery({
        queryKey: ["time-logs-for-day", assignmentId, dateStr],
        queryFn: async () => {
            const res = await fetch(`/api/time-logs?assignmentId=${assignmentId}&from=${dateStr}&to=${dateStr}&perPage=1000`);
            const data = await res.json();
            return data.timeLogs || [];
        },
        enabled: !!assignmentId && !!dateStr,
    });

    const loggedIdByBlock = useMemo(() => {
        const map = new Map();
        (existingLogs || []).forEach(l => map.set(l.assignmentBlockId, l.id));
        return map;
    }, [existingLogs]);

    // fullDayHours is read through a ref (not a dependency below) so a background refetch of
    // company settings can't reset rows and wipe in-progress edits or failed-row error state —
    // rows should only rebuild when the assignment or date actually changes.
    const fullDayHoursRef = useRef(fullDayHours);
    fullDayHoursRef.current = fullDayHours;

    const [rows, setRows] = useState([]);
    useEffect(() => {
        setRows(availableBlocks.map(b => buildRow(b, fullDayHoursRef.current)));
    }, [availableBlocks]);

    const [commonTimedShift, setCommonTimedShift] = useState(false);
    const [commonStartTime, setCommonStartTime] = useState("");
    const [commonHours, setCommonHours] = useState(fullDayHours);
    // fullDayHours starts as an "|| 8" fallback in the parent before company settings load —
    // correct the common-hours default once the real value arrives.
    useEffect(() => {
        setCommonHours(fullDayHours);
    }, [fullDayHours]);
    const [remarks, setRemarks] = useState("");

    const updateRow = (blockId, patch) => {
        setRows(prev => prev.map(r => (r.blockId === blockId ? { ...r, ...patch } : r)));
    };

    const applyToAll = () => {
        setRows(prev => prev.map(r => {
            if (r.isQtyBased || loggedIdByBlock.has(r.blockId) || r.status === "success") return r;
            return {
                ...r,
                isTimedShift: commonTimedShift,
                shiftStartTime: commonTimedShift ? commonStartTime : r.shiftStartTime,
                workedHours: commonHours !== "" ? Number(commonHours) : r.workedHours,
            };
        }));
        toast.success("Applied to all editable rows below");
    };

    const submit = async () => {
        const eligible = rows.filter(r => !loggedIdByBlock.has(r.blockId) && r.status !== "success");
        if (eligible.length === 0) {
            toast.error("Nothing to save — every block already has a time log for this date.");
            return;
        }
        for (const r of eligible) {
            if (!r.isQtyBased && r.isTimedShift && !isValidShiftTimeString(r.shiftStartTime)) {
                toast.error(`${r.label}: a valid start time is required for a timed shift.`);
                return;
            }
            if (!r.isQtyBased && (r.workedHours === "" || Number(r.workedHours) < 0 || Number(r.workedHours) > 24)) {
                toast.error(`${r.label}: worked hours must be between 0 and 24.`);
                return;
            }
            if (r.isQtyBased && (r.quantity === "" || Number(r.quantity) < 0)) {
                toast.error(`${r.label}: quantity must be a positive number.`);
                return;
            }
        }

        onSubmittingChange?.(true);
        let successCount = 0, failCount = 0;
        // Sequential on purpose: each POST re-checks shift-overlap against rows already
        // inserted this pass — running these in parallel would race the same read-then-write check.
        for (const r of eligible) {
            updateRow(r.blockId, { status: "saving", errorMessage: null, errorConflict: null });
            const payload = {
                date: dateStr,
                assignmentId: Number(assignmentId),
                assignmentBlockId: r.blockId,
                workType: r.isQtyBased ? (r.blockType === "MATERIAL" ? "Material" : "Labour") : "Full Day",
                workedHours: r.isQtyBased ? 0 : Number(r.workedHours || 0),
                quantity: r.isQtyBased ? Number(r.quantity || 1) : null,
                isWeekend: !!isWeekend,
                isHoliday: !!isHoliday,
                isTimedShift: r.isQtyBased ? false : !!r.isTimedShift,
                shiftStartTime: r.isQtyBased ? null : (r.isTimedShift ? r.shiftStartTime : null),
                remarks: remarks || undefined,
            };
            try {
                const res = await fetch("/api/time-logs", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload),
                });
                const data = await res.json();
                if (!res.ok) {
                    const err = new Error(data.message || "Failed to save");
                    err.conflict = data.conflict || null;
                    throw err;
                }
                updateRow(r.blockId, { status: "success", errorMessage: null, errorConflict: null });
                successCount++;
            } catch (err) {
                updateRow(r.blockId, { status: "error", errorMessage: err.message, errorConflict: err.conflict || null });
                failCount++;
            }
        }
        onSubmittingChange?.(false);
        await queryClient.invalidateQueries({ queryKey: ["time-logs"], refetchType: "all" });
        queryClient.invalidateQueries({ queryKey: ["time-logs-for-day", assignmentId, dateStr] });

        if (failCount === 0) {
            toast.success(`${successCount} time log${successCount === 1 ? "" : "s"} created`);
            onDone?.();
        } else {
            toast.error(`${successCount} saved, ${failCount} failed — fix the highlighted row${failCount === 1 ? "" : "s"} and try again.`);
        }
    };

    useImperativeHandle(ref, () => ({ submit }));

    const hourBasedCount = rows.filter(r => !r.isQtyBased && !loggedIdByBlock.has(r.blockId)).length;

    return (
        <div className="space-y-4">
            {loadingExisting && <p className="text-xs text-muted-foreground">Checking existing logs for this date…</p>}

            {hourBasedCount > 0 && (
                <div className="flex flex-col gap-3 p-3 border rounded-md bg-muted/20">
                    <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                            <Switch checked={commonTimedShift} onCheckedChange={setCommonTimedShift} size="sm" />
                            <span className="text-sm font-medium">Timed shift (common)</span>
                        </div>
                        <Button type="button" size="sm" variant="outline" onClick={applyToAll}>
                            Apply to all rows
                        </Button>
                    </div>
                    <div className="grid grid-cols-2 gap-3 max-w-md">
                        {commonTimedShift && (
                            <div className="space-y-2">
                                <Label className="text-xs text-muted-foreground">Start Time</Label>
                                <Input type="time" value={commonStartTime} onChange={e => setCommonStartTime(e.target.value)} />
                            </div>
                        )}
                        <div className="space-y-2">
                            <Label className="text-xs text-muted-foreground">Hours</Label>
                            <Input type="number" step="0.5" min="0" max="24" value={commonHours} onChange={e => setCommonHours(e.target.value)} />
                        </div>
                    </div>
                    <p className="text-xs text-muted-foreground">
                        Set a start time and/or hours here, then click &quot;Apply to all rows&quot; to copy them into every block below — each row stays editable afterward.
                    </p>
                </div>
            )}

            {rows.length === 0 && !loadingExisting && (
                <p className="text-sm text-muted-foreground">No deployment blocks are scheduled for this assignment on this date.</p>
            )}

            <div className="space-y-2">
                {rows.map(row => {
                    const alreadyLogged = loggedIdByBlock.has(row.blockId);
                    return (
                    <div
                        key={row.blockId}
                        className={cn(
                            "border rounded-md p-3 flex flex-col gap-3 md:flex-row md:items-center md:justify-between",
                            alreadyLogged && "bg-muted/40",
                            row.status === "error" && "border-destructive"
                        )}
                    >
                        <div className="flex items-center gap-2 min-w-0">
                            {row.status === "success" && <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />}
                            {row.status === "saving" && <Loader2 className="h-4 w-4 animate-spin shrink-0" />}
                            {row.status === "error" && <XCircle className="h-4 w-4 text-destructive shrink-0" />}
                            <div className="min-w-0">
                                <p className="text-sm font-medium truncate">
                                    <AssignmentBlockLink block={row.raw} label={row.label} className="text-blue-600 dark:text-blue-400 hover:underline text-left truncate">
                                        {row.label}
                                    </AssignmentBlockLink>
                                </p>
                                {alreadyLogged && <Badge variant="secondary" className="mt-1">Already logged</Badge>}
                                {row.status === "error" && (
                                    <div className="mt-1">
                                        <p className="text-xs text-destructive">{row.errorMessage}</p>
                                        {row.errorConflict?.assignmentId && (
                                            <p className="text-xs mt-0.5">
                                                Conflicting entry:{" "}
                                                <AssignmentLink assignmentId={row.errorConflict.assignmentId} className="text-xs underline text-destructive font-medium">
                                                    {row.errorConflict.assignmentCode || `Assignment #${row.errorConflict.assignmentId}`}
                                                </AssignmentLink>
                                                {" "}({row.errorConflict.project} — {row.errorConflict.customer})
                                                {row.errorConflict.blockPosition ? `, block #${row.errorConflict.blockPosition}` : ""}
                                            </p>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>

                        {alreadyLogged ? (
                            <a href={`/time-logs/${loggedIdByBlock.get(row.blockId)}/edit`} className="text-xs text-primary underline shrink-0">
                                Edit existing
                            </a>
                        ) : (
                            <div className="flex flex-wrap items-end gap-3">
                                {!row.isQtyBased && (
                                    <>
                                        <div className="flex flex-col gap-1">
                                            <Label className="text-[10px] text-muted-foreground">Timed Shift</Label>
                                            <label className="flex items-center h-10 gap-2">
                                                <input
                                                    type="checkbox"
                                                    className="h-4 w-4"
                                                    checked={row.isTimedShift}
                                                    onChange={e => updateRow(row.blockId, { isTimedShift: e.target.checked })}
                                                    disabled={row.status === "saving" || row.status === "success"}
                                                />
                                            </label>
                                        </div>
                                        {row.isTimedShift && (
                                            <div className="flex flex-col gap-1">
                                                <Label className="text-[10px] text-muted-foreground">Start Time</Label>
                                                <Input
                                                    type="time"
                                                    className="w-28"
                                                    value={row.shiftStartTime || ""}
                                                    onChange={e => updateRow(row.blockId, { shiftStartTime: e.target.value })}
                                                    disabled={row.status === "saving" || row.status === "success"}
                                                />
                                            </div>
                                        )}
                                        <div className="flex flex-col">
                                            <Label className="text-[10px] text-muted-foreground">Hours</Label>
                                            <Input
                                                type="number"
                                                step="0.5"
                                                min="0"
                                                max="24"
                                                className="w-20"
                                                value={row.workedHours}
                                                onChange={e => updateRow(row.blockId, { workedHours: e.target.value })}
                                                disabled={row.status === "saving" || row.status === "success"}
                                            />
                                        </div>
                                    </>
                                )}
                                {row.isQtyBased && (
                                    <div className="flex flex-col">
                                        <Label className="text-[10px] text-muted-foreground">Quantity</Label>
                                        <Input
                                            type="number"
                                            step="1"
                                            min="0"
                                            className="w-20"
                                            value={row.quantity}
                                            onChange={e => updateRow(row.blockId, { quantity: e.target.value })}
                                            disabled={row.status === "saving" || row.status === "success"}
                                        />
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                    );
                })}
            </div>

            {rows.length > 0 && (
                <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">Remarks (applied to every entry created)</Label>
                    <Textarea value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="Optional remarks..." />
                </div>
            )}
        </div>
    );
});
