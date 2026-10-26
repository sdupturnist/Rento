"use client";
import { useState, useEffect, useRef, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient, useMutation, useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import * as z from "zod";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage, } from "@/app/Components/ui/form";
import { Input } from "@/app/Components/ui/input";
import { Textarea } from "@/app/Components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, } from "@/app/Components/ui/select";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";
import { Switch } from "@/app/Components/ui/switch";
import { toast } from "sonner";
import { Calendar } from "lucide-react";
import { FormCard } from "@/app/Components/ui/form-card";
import { StickyFooter } from "@/app/Components/ui/sticky-footer";
import { computeShiftStartAt, formatShiftLabel, isValidShiftTimeString } from "@/app/lib/shift-utils";
import { toLocalDateStr } from "@/app/lib/date-utils";
import { BulkTimeLogEntry } from "@/app/Components/time-logs/BulkTimeLogEntry";
import { AssignmentLink } from "@/app/Components/assignments/AssignmentLink";
import { AssignmentBlockLink } from "@/app/Components/assignments/AssignmentBlockLink";
const timeLogSchema = z.object({
    date: z.date({ message: "Date is required" }),
    assignmentId: z.coerce.number().min(1, "Assignment is required"),
    assignmentBlockId: z.coerce.number().min(1, "Block is required"),
    workType: z.string().optional(),
    workedHours: z.coerce.number().min(0).max(24, "Cannot exceed 24 hours").optional().nullable(),
    quantity: z.coerce.number().min(0, "Quantity must be positive").optional().nullable(),
    isWeekend: z.coerce.boolean().default(false),
    isHoliday: z.coerce.boolean().default(false),
    // One-off/override shift flag for this specific log entry — independent of whatever
    // the underlying block is configured with (see api/time-logs/route.js POST).
    isTimedShift: z.coerce.boolean().default(false),
    shiftStartTime: z.string().nullable().optional(),
    remarks: z.string().optional(),
}).refine(v => !v.isTimedShift || isValidShiftTimeString(v.shiftStartTime), {
    message: "A valid start time is required for a timed shift",
    path: ["shiftStartTime"],
});
export function TimeLogForm({ initialData }) {
    const router = useRouter();
    const queryClient = useQueryClient();
    const [assignments, setAssignments] = useState([]);
    const [entryMode, setEntryMode] = useState("single");
    const [bulkSubmitting, setBulkSubmitting] = useState(false);
    const bulkRef = useRef(null);
    const [conflictDetail, setConflictDetail] = useState(null);

    const form = useForm({
        resolver: zodResolver(timeLogSchema),
        defaultValues: {
            date: initialData ? new Date(initialData.date) : new Date(),
            assignmentId: initialData?.assignmentId || 0,
            assignmentBlockId: initialData?.assignmentBlockId || 0,
            workType: initialData?.workType || "Full Day",
            workedHours: initialData?.workedHours !== undefined ? initialData.workedHours : 8,
            quantity: initialData?.quantity !== undefined ? initialData.quantity : 1,
            isWeekend: initialData?.isWeekend || false,
            isHoliday: initialData?.isHoliday || false,
            isTimedShift: !!initialData?.isTimedShift,
            shiftStartTime: initialData?.shiftStartAt
                ? new Date(initialData.shiftStartAt).toTimeString().slice(0, 5)
                : null,
            remarks: initialData?.remarks || "",
        },
    });

    const watchedAssignmentId = form.watch("assignmentId");
    const watchedBlockId = form.watch("assignmentBlockId");
    const watchedDate = form.watch("date");

    // Fetch Assignments on Mount — use a large perPage so all active assignments appear in the dropdown
    const { data: assignmentsData } = useQuery({
        queryKey: ["assignments-active"],
        queryFn: async () => {
            const res = await fetch("/api/assignments?status=ACTIVE&perPage=1000&page=1");
            const data = await res.json();
            return data.assignments || [];
        },
    });

    useEffect(() => {
        if (assignmentsData) setAssignments(assignmentsData);
    }, [assignmentsData]);

    // Fetch dynamic assignment details (to get detailed blocks and detour children)
    const { data: assignmentDetails } = useQuery({
        queryKey: ["assignment-details", watchedAssignmentId],
        queryFn: async () => {
            if (!watchedAssignmentId || watchedAssignmentId === "0" || watchedAssignmentId === 0) return null;
            const res = await fetch(`/api/assignments/${watchedAssignmentId}`);
            return res.json();
        },
        enabled: !!watchedAssignmentId && watchedAssignmentId !== "0" && watchedAssignmentId !== 0,
    });

    // Memoized so the array reference is stable across unrelated re-renders — BulkTimeLogEntry
    // resets its row state whenever this prop changes, so a fresh array every render would wipe
    // in-progress edits any time the parent re-renders for an unrelated reason (e.g. a watched field).
    const availableBlocks = useMemo(() => {
        const blocks = [];
        if (!assignmentDetails?.blocks) return blocks;
        const dateStr = watchedDate ? toLocalDateStr(watchedDate) : null;
        // Only offer blocks whose own deployment window covers the selected day —
        // matches the automated generator's date check in timeLogGenerator.js.
        const inRange = (b) => {
            if (!dateStr) return true;
            const start = b.startDate ? toLocalDateStr(b.startDate) : null;
            const end = b.endDate ? toLocalDateStr(b.endDate) : null;
            if (start && dateStr < start) return false;
            if (end && dateStr > end) return false;
            return true;
        };
        assignmentDetails.blocks.forEach(b => {
            if (b.blockType === "DETOUR") {
                if (b.detourChildren) {
                    b.detourChildren.forEach(child => {
                        if (!inRange(child)) return;
                        let resourceLabel = "";
                        if (child.blockType === "VEHICLE" && child.vehicle) {
                            resourceLabel = `Vehicle: ${child.vehicle.vehicleCode}${child.vehicle.regNo ? ` - ${child.vehicle.regNo}` : ""}${child.withOperator && child.operator ? ` (Operator: ${child.operator.name})` : ""}`;
                        } else if (child.blockType === "OPERATOR" && child.operator) {
                            resourceLabel = `Operator: ${child.operator.name}`;
                        } else if (child.blockType === "MATERIAL" && child.material) {
                            resourceLabel = `Material: ${child.material.name}`;
                        } else if (child.blockType === "LABOUR" && child.labour) {
                            resourceLabel = `Labour: ${child.labour.labourType}`;
                        } else {
                            resourceLabel = `${child.blockType} Resource`;
                        }
                        blocks.push({
                            id: child.id,
                            blockType: child.blockType,
                            label: `Detour: ${b.detourTemplate?.name || "Detour"} -> ${resourceLabel}`,
                            raw: child,
                        });
                    });
                }
            } else {
                if (!inRange(b)) return;
                let resourceLabel = "";
                if (b.blockType === "VEHICLE" && b.vehicle) {
                    resourceLabel = `${b.vehicle.vehicleCode}${b.vehicle.regNo ? ` - ${b.vehicle.regNo}` : ""}${b.withOperator && b.operator ? ` (Operator: ${b.operator.name})` : ""}`;
                } else if (b.blockType === "OPERATOR" && b.operator) {
                    resourceLabel = `Operator: ${b.operator.name}`;
                } else if (b.blockType === "MATERIAL" && b.material) {
                    resourceLabel = `Material: ${b.material.name}`;
                } else if (b.blockType === "LABOUR" && b.labour) {
                    resourceLabel = `Labour: ${b.labour.labourType}`;
                } else {
                    resourceLabel = `${b.blockType} Resource`;
                }
                blocks.push({
                    id: b.id,
                    blockType: b.blockType,
                    label: `${b.blockType}: ${resourceLabel}`,
                    raw: b,
                });
            }
        });
        return blocks;
    }, [assignmentDetails, watchedDate]);

    const selectedBlock = availableBlocks.find(b => b.id === Number(watchedBlockId));
    const blockType = selectedBlock?.blockType || initialData?.blockType || "VEHICLE";
    // Person-mode labour is hours-based (like an operator). The mode is read from the labour
    // row / saved log snapshot, never the live global setting.
    const isPersonLabour = blockType === "LABOUR" && (selectedBlock
        ? selectedBlock.raw?.labour?.labourMode === "PERSON"
        : initialData?.labourMode === "PERSON");
    const isQtyBased = blockType === "MATERIAL" || (blockType === "LABOUR" && !isPersonLabour);

    const watchedIsTimedShift = form.watch("isTimedShift");
    const watchedShiftStartTime = form.watch("shiftStartTime");
    const watchedWorkedHours = form.watch("workedHours");
    let shiftPreview = null;
    if (watchedIsTimedShift && isValidShiftTimeString(watchedShiftStartTime) && Number(watchedWorkedHours) > 0) {
        // The calendar date here is a throwaway — only the time-of-day math matters for the preview.
        const startAt = computeShiftStartAt("2000-01-01", watchedShiftStartTime);
        shiftPreview = formatShiftLabel(startAt, Number(watchedWorkedHours));
    }

    // Fetch Company Settings (Full Day Hours, Weekend Days)
    const [weekendDays, setWeekendDays] = useState([]);
    const { data: companyData } = useQuery({
        queryKey: ["company-settings"],
        queryFn: async () => {
            const res = await fetch("/api/settings/company");
            return res.json();
        },
    });
    const fullDayHours = Number(companyData?.fullDayHours) || 8;
    useEffect(() => {
        if (companyData?.weekendDays) {
            setWeekendDays(Array.isArray(companyData.weekendDays) ? companyData.weekendDays : []);
        }
    }, [companyData]);

    // Default Worked Hours to the Full Day Hours setting for new, unset entries
    useEffect(() => {
        if (!initialData && !watchedBlockId) {
            form.setValue("workedHours", fullDayHours);
        }
    }, [fullDayHours, initialData, watchedBlockId, form]);

    // Set default hours or quantity when block changes
    useEffect(() => {
        if (watchedBlockId && availableBlocks.length > 0 && !initialData) {
            const block = availableBlocks.find(b => b.id === Number(watchedBlockId));
            if (block) {
                if (block.blockType === "VEHICLE" || block.blockType === "OPERATOR" || (block.blockType === "LABOUR" && block.raw?.labour?.labourMode === "PERSON")) {
                    // A timed-shift block's hours ARE its defined shift duration — the legacy
                    // "planned overtime hours" concept doesn't apply to it.
                    const hours = block.raw?.isTimedShift
                        ? Number(block.raw?.shiftDurationHours || 0)
                        : (block.raw?.defaultHours || (fullDayHours + Number(block.raw?.plannedOvertimeHours || 0)));
                    form.setValue("workedHours", hours);
                    // Default the shift toggle from the block's own pattern — still fully
                    // editable below (a one-off shift, or a correction to the block default).
                    form.setValue("isTimedShift", !!block.raw?.isTimedShift);
                    form.setValue("shiftStartTime", block.raw?.shiftStartTime ? String(block.raw.shiftStartTime).slice(0, 5) : null);
                } else if (block.blockType === "MATERIAL" || block.blockType === "LABOUR") {
                    const qty = block.raw?.quantity || 1;
                    form.setValue("quantity", qty);
                }
            }
        }
    }, [watchedBlockId, availableBlocks, initialData, fullDayHours, form]);
    useEffect(() => {
        if (watchedDate && weekendDays.length > 0) {
            // Editing: keep the stored flag until the date is actually moved, so a remarks-only
            // save never changes how the log's hours are split. (The server re-splits only when
            // the flag or the hours really change; how a weekend day is billed follows the
            // company "weekend treated as" setting, same as auto-generated logs.)
            if (initialData && format(watchedDate, "yyyy-MM-dd") === format(new Date(initialData.date), "yyyy-MM-dd")) return;
            const dayName = format(watchedDate, "EEEE");
            const isWeekend = weekendDays.includes(dayName);
            form.setValue("isWeekend", isWeekend);
        }
    }, [watchedDate, weekendDays, form, initialData]);
    const { mutate: saveTimeLog, isPending: loading } = useMutation({
        mutationFn: async (values) => {
            const url = initialData ? `/api/time-logs/${initialData.id}` : "/api/time-logs";
            const method = initialData ? "PUT" : "POST";
            const res = await fetch(url, {
                method,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(values),
            });
            const data = await res.json();
            if (res.status === 409) {
                const err = new Error(data.message || "Duplicate time log exists");
                err.conflict = data.conflict || null;
                throw err;
            }
            if (!res.ok) {
                throw new Error(data.message || "Something went wrong");
            }
            return data;
        },
        onSuccess: async () => {
            setConflictDetail(null);
            toast.success(initialData ? "Time log updated" : "Time log created");
            // Invalidate and wait for refetch to complete BEFORE navigating,
            // so the list page has fresh data the moment it mounts.
            await queryClient.invalidateQueries({
                queryKey: ["time-logs"],
                refetchType: "all",
            });
            router.refresh();
            router.push("/time-logs");
        },
        onError: (error) => {
            setConflictDetail(error.conflict ? { ...error.conflict, message: error.message } : null);
            toast.error(error.message);
        },
    });
    const onSubmit = (values) => {
        setConflictDetail(null);
        const payload = {
            ...values,
            workedHours: isQtyBased ? 0 : Number(values.workedHours || 0),
            quantity: isQtyBased ? Number(values.quantity || 1) : null,
            workType: isQtyBased ? (blockType === "MATERIAL" ? "Material" : "Labour") : (values.workType || "Full Day"),
            isTimedShift: isQtyBased ? false : !!values.isTimedShift,
            shiftStartTime: isQtyBased ? null : (values.isTimedShift ? values.shiftStartTime : null),
        };
        saveTimeLog(payload);
    };
    return (<Form {...form}>
            <form onSubmit={entryMode === "single" ? form.handleSubmit(onSubmit) : (e) => e.preventDefault()} className="space-y-8 pb-24">
                <FormCard title="Time Log Details" description="Record daily vehicle and operator time" icon={Calendar}>
                    <div className="grid gap-6 md:grid-cols-2">

                        <div className="md:col-span-2">
                            <FormField control={form.control} name="date" render={({ field }) => (<FormItem>
                                        <FormLabel>Date <span className="text-red-500">*</span></FormLabel>
                                        <FormControl>
                                            <FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="Select date"/>
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>)}/>
                        </div>

                        <div className="md:col-span-2">
                            <FormField control={form.control} name="assignmentId" render={({ field }) => (<FormItem>
                                    <FormLabel>Assignment <span className="text-red-500">*</span></FormLabel>
                                    <FormDescription>Format: Assignment ID - Project - Customer</FormDescription>
                                    <Select onValueChange={field.onChange} value={field.value ? String(field.value) : undefined} disabled={!!initialData}>
                                        <FormControl>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Select Assignment"/>
                                            </SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            {assignments.map((assignment) => (<SelectItem key={assignment.id} value={String(assignment.id)}>
                                                    {assignment.assignmentCode} - {assignment.project?.name || "No Project"} - {assignment.customer?.companyName || "Internal"}
                                                </SelectItem>))}
                                        </SelectContent>
                                    </Select>
                                    {field.value ? (() => {
                                        const selectedAssignment = assignments.find(a => String(a.id) === String(field.value));
                                        return selectedAssignment ? (
                                            <p className="text-xs text-muted-foreground mt-1.5">
                                                Selected: <AssignmentLink assignmentId={selectedAssignment.id} hideBlocks>
                                                    {selectedAssignment.assignmentCode} - {selectedAssignment.project?.name || "No Project"} - {selectedAssignment.customer?.companyName || "Internal"}
                                                </AssignmentLink>
                                            </p>
                                        ) : null;
                                    })() : null}
                                    <FormMessage />
                                </FormItem>)}/>
                        </div>

                        {entryMode === "single" && (
                            <div className="md:col-span-2">
                                <FormField control={form.control} name="assignmentBlockId" render={({ field }) => (<FormItem>
                                        <FormLabel>Deployment Block <span className="text-red-500">*</span></FormLabel>
                                        <Select onValueChange={field.onChange} value={field.value ? String(field.value) : undefined} disabled={!watchedAssignmentId || !!initialData}>
                                            <FormControl>
                                                <SelectTrigger>
                                                    <SelectValue placeholder={initialData ? "Loading Block..." : "Select Block"}/>
                                                </SelectTrigger>
                                            </FormControl>
                                            <SelectContent>
                                                {availableBlocks.map((b) => (<SelectItem key={b.id} value={String(b.id)}>
                                                        {b.label}
                                                    </SelectItem>))}
                                                {initialData && availableBlocks.length === 0 && (
                                                    <SelectItem value={String(initialData.assignmentBlockId)}>
                                                        {initialData.resourceNameSnapshot || `Block #${initialData.assignmentBlockId}`}
                                                    </SelectItem>
                                                )}
                                            </SelectContent>
                                        </Select>
                                        {selectedBlock && (
                                            <p className="text-xs text-muted-foreground mt-1.5">
                                                Selected: <AssignmentBlockLink block={selectedBlock.raw} label={selectedBlock.label}>
                                                    {selectedBlock.label}
                                                </AssignmentBlockLink>
                                            </p>
                                        )}
                                        <FormMessage />
                                    </FormItem>)}/>
                            </div>
                        )}

                        {/* Work Type Removed from UI - defaults to 'Full Day' via form defaultValues */}
                        <input type="hidden" {...form.register("workType")}/>

                        {!initialData && (
                            <div className="md:col-span-2 flex items-center justify-between gap-3 p-3 border rounded-md bg-muted/30">
                                <div className="space-y-0.5">
                                    <div className="text-sm font-medium">Enter all blocks for this day</div>
                                    <div className="text-xs text-muted-foreground">
                                        {watchedAssignmentId
                                            ? "Switch on to fill in every deployment block scheduled for this assignment on the selected date, from one screen, instead of picking a single block."
                                            : "Select an assignment first."}
                                    </div>
                                </div>
                                <Switch
                                    checked={entryMode === "bulk"}
                                    onCheckedChange={(checked) => setEntryMode(checked ? "bulk" : "single")}
                                    disabled={!watchedAssignmentId}
                                />
                            </div>
                        )}

                        {entryMode === "bulk" && watchedAssignmentId && (
                            <div className="md:col-span-2">
                                <BulkTimeLogEntry
                                    ref={bulkRef}
                                    date={watchedDate}
                                    assignmentId={watchedAssignmentId}
                                    availableBlocks={availableBlocks}
                                    isWeekend={form.watch("isWeekend")}
                                    isHoliday={form.watch("isHoliday")}
                                    fullDayHours={fullDayHours}
                                    onSubmittingChange={setBulkSubmitting}
                                    onDone={() => {
                                        router.refresh();
                                        router.push("/time-logs");
                                    }}
                                />
                            </div>
                        )}

                        {entryMode === "single" && !isQtyBased && (
                            <div className="md:col-span-2 flex flex-col gap-3 p-3 border rounded-md">
                                <FormField control={form.control} name="isTimedShift" render={({ field }) => (
                                    <FormItem className="flex flex-row items-center space-x-3 space-y-0">
                                        <FormControl>
                                            <input type="checkbox" checked={!!field.value} onChange={field.onChange} className="h-4 w-4"/>
                                        </FormControl>
                                        <div className="space-y-1 leading-none">
                                            <FormLabel>Timed shift</FormLabel>
                                            <FormDescription className="text-xs">
                                                Record a specific start time for this entry instead of a full day —
                                                independent of the block's own shift setup (a one-off shift, or a
                                                corrected start time for a day it started late).
                                            </FormDescription>
                                        </div>
                                    </FormItem>
                                )}/>
                                {!!watchedIsTimedShift && (
                                    <FormField control={form.control} name="shiftStartTime" render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Shift Start Time <span className="text-red-500">*</span></FormLabel>
                                            <FormControl>
                                                <Input type="time" {...field} value={field.value || ""}/>
                                            </FormControl>
                                            {shiftPreview && (
                                                <FormDescription className="text-xs">
                                                    {shiftPreview}
                                                    {shiftPreview.includes("(+1)") && " — crosses midnight into the next day."}
                                                    {" "}Worked hours below is the shift's duration.
                                                </FormDescription>
                                            )}
                                            <FormMessage />
                                        </FormItem>
                                    )}/>
                                )}
                            </div>
                        )}

                        {entryMode === "single" && (
                            <div className="grid grid-cols-2 gap-4 md:col-span-2">
                                {isQtyBased ? (
                                    <FormField control={form.control} name="quantity" render={({ field }) => (<FormItem>
                                                <FormLabel>Quantity <span className="text-red-500">*</span></FormLabel>
                                                <FormControl>
                                                    <Input type="number" step="1" min="1" {...field} onChange={e => field.onChange(Number(e.target.value))}/>
                                                </FormControl>
                                                <FormMessage />
                                            </FormItem>)}/>
                                ) : (
                                    <FormField control={form.control} name="workedHours" render={({ field }) => (<FormItem>
                                                <FormLabel>Worked Hours <span className="text-red-500">*</span></FormLabel>
                                                <FormControl>
                                                    <Input type="number" step="0.5" min="0" max="24" {...field} onChange={e => field.onChange(Number(e.target.value))}/>
                                                </FormControl>
                                                <FormMessage />
                                            </FormItem>)}/>
                                )}
                            </div>
                        )}

                        <div className="flex gap-6 md:col-span-2">
                            {/* Weekend Indicator - Only show if true */}
                            {form.getValues("isWeekend") && (<div className="p-3 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-md flex items-center gap-2 text-amber-800 text-sm flex-1">
                                    <span className="font-semibold">Note:</span>
                                    This date falls on a weekend as per company settings.
                                </div>)}

                            {/* Hidden field to ensure value is submitted */}
                            <input type="hidden" {...form.register("isWeekend")}/>
                            <FormField control={form.control} name="isHoliday" render={({ field }) => (<FormItem className="flex flex-row items-center space-x-3 space-y-0 rounded-md border p-4 shadow-sm h-full">
                                        <FormControl>
                                            <input type="checkbox" checked={field.value} onChange={field.onChange} className="h-4 w-4"/>
                                        </FormControl>
                                        <div className="space-y-1 leading-none">
                                            <FormLabel>
                                                Is Holiday?
                                            </FormLabel>
                                        </div>
                                    </FormItem>)}/>
                        </div>

                        {entryMode === "single" && (
                            <div className="md:col-span-2">
                                <FormField control={form.control} name="remarks" render={({ field }) => (<FormItem>
                                            <FormLabel>Remarks</FormLabel>
                                            <FormControl>
                                                <Textarea {...field} placeholder="Optional remarks..."/>
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>)}/>
                            </div>
                        )}

                        {entryMode === "single" && conflictDetail?.assignmentId && (
                            <div className="md:col-span-2 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded p-3 text-sm text-red-800 dark:text-red-300">
                                {conflictDetail.message && <p>{conflictDetail.message}</p>}
                                <p className="mt-1">
                                    Conflicting entry:{" "}
                                    <AssignmentLink assignmentId={conflictDetail.assignmentId} className="underline font-medium">
                                        {conflictDetail.assignmentCode || `Assignment #${conflictDetail.assignmentId}`}
                                    </AssignmentLink>
                                    {" "}({conflictDetail.project} — {conflictDetail.customer})
                                    {conflictDetail.blockPosition ? `, block #${conflictDetail.blockPosition}` : ""}
                                </p>
                            </div>
                        )}

                    </div>
                </FormCard>

                <StickyFooter
                    isSaving={entryMode === "single" ? loading : bulkSubmitting}
                    cancelLink="/time-logs"
                    saveLabel={entryMode === "single" ? (initialData ? "Update Time Log" : "Create Time Log") : "Save All Entries"}
                    onSave={entryMode === "bulk" ? () => bulkRef.current?.submit() : undefined}
                />
            </form>
        </Form>);
}