"use client";
import { useEffect, useRef } from "react";
import { useForm, Controller } from "react-hook-form";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Label } from "@/app/Components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, } from "@/app/Components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/app/Components/ui/dialog";
import { toast } from "sonner";
import { Loader2, Play, CalendarPlus, Lock, AlertTriangle } from "lucide-react";
import { useState } from "react";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
export function TimeBillingSettings({ onDirtyStateChange }) {
    const [generating, setGenerating] = useState(false);
    const autoDailyEnabled = true;
    const lastFullDay = useRef(8); // last valid Full Day value, to move "OT starts after" along with it
    const { register, handleSubmit, reset, control, watch, getValues, setValue, formState: { isSubmitting, isDirty, errors } } = useForm({
        defaultValues: {
            fullDayHours: 8,
            overtimeStartsAfter: 8,
            overtimeMultiplier: 1.5,
            holidayMultiplier: 2.0,
            weekendTreatedAs: "OVERTIME",
            monthlyRateBasis: "FIXED_30",
        }
    });
    const watchedFullDay = Number(watch("fullDayHours"));
    const watchedOtStarts = Number(watch("overtimeStartsAfter"));
    const otBeforeFullDay = watchedFullDay > 0 && watchedOtStarts > 0 && watchedOtStarts < watchedFullDay;
    const sanitizeData = (data) => {
        return {
            fullDayHours: data.fullDayHours ?? 8,
            overtimeStartsAfter: data.overtimeStartsAfter ?? 8,
            overtimeMultiplier: data.overtimeMultiplier ?? 1.5,
            holidayMultiplier: data.holidayMultiplier ?? 2.0,
            weekendTreatedAs: data.weekendTreatedAs ?? "OVERTIME",
            monthlyRateBasis: data.monthlyRateBasis ?? "FIXED_30",
        };
    };
    useEffect(() => {
        fetch("/api/settings/company")
            .then(res => res.json())
            .then(data => {
                const clean = sanitizeData(data);
                lastFullDay.current = Number(clean.fullDayHours) || 8;
                reset(clean);
            })
            .catch(() => toast.error("Failed to load settings"));
    }, [reset]);
    useEffect(() => {
        if (onDirtyStateChange) {
            onDirtyStateChange(isDirty);
        }
    }, [isDirty, onDirtyStateChange]);

    // Missing Logs State
    const [missingLogsOpen, setMissingLogsOpen] = useState(false);
    const [assignments, setAssignments] = useState([]);
    const [selectedAssignmentIds, setSelectedAssignmentIds] = useState([]);
    const [generatingMissing, setGeneratingMissing] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");

    // Fetch assignments when dialog opens
    useEffect(() => {
        if (missingLogsOpen && assignments.length === 0) {
            fetch("/api/assignments?perPage=100") // get recent assignments
                .then(res => res.json())
                .then(data => {
                    const allAssignments = data.assignments || [];
                    const activeAndCompleted = allAssignments.filter(a => a.status === "ACTIVE" || a.status === "COMPLETED");
                    setAssignments(activeAndCompleted);
                })
                .catch(err => {
                    toast.error("Failed to fetch assignments");
                    console.error(err);
                });
        }
    }, [missingLogsOpen, assignments.length]);

    const filteredAssignments = assignments.filter(a => {
        const code = a.assignmentCode || "";
        const client = a.isInternal ? "Internal Operations" : (a.customer?.companyName || "");
        return code.toLowerCase().includes(searchQuery.toLowerCase()) || client.toLowerCase().includes(searchQuery.toLowerCase());
    });

    const handleMissingLogsSubmit = async () => {
        if (selectedAssignmentIds.length === 0) {
            toast.error("Please select at least one assignment");
            return;
        }
        setGeneratingMissing(true);
        try {
            const res = await fetch("/api/admin/generate-missing-logs", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    assignmentIds: selectedAssignmentIds.map(id => parseInt(id))
                })
            });
            const data = await res.json();
            if (res.ok) {
                toast.success(data.message || `Generated ${data.createdCount} logs.`);
                setMissingLogsOpen(false);
                setSelectedAssignmentIds([]);
                setSearchQuery("");
            } else {
                toast.error(data.message || "Failed to generate missing logs");
            }
        } catch (e) {
            toast.error("An error occurred");
        } finally {
            setGeneratingMissing(false);
        }
    };
    const onSubmit = async (data) => {
        try {
            // Convert strings to numbers for numeric fields
            const numericData = {
                ...data,
                fullDayHours: Number(data.fullDayHours),
                overtimeStartsAfter: Number(data.overtimeStartsAfter),
                overtimeMultiplier: Number(data.overtimeMultiplier),
                holidayMultiplier: Number(data.holidayMultiplier),
            };
            const res = await fetch("/api/settings/company", {
                method: "POST",
                body: JSON.stringify(numericData),
                headers: { "Content-Type": "application/json" }
            });
            if (res.ok) {
                toast.success("Settings saved successfully");
                const updated = await res.json();
                const clean = sanitizeData(updated);
                lastFullDay.current = Number(clean.fullDayHours) || 8;
                reset(clean);
            }
            else {
                const err = await res.json().catch(() => null);
                toast.error(err?.message || "Failed to save settings");
            }
        }
        catch (e) {
            toast.error("Error saving settings");
        }
    };
    const handleGenerateLogs = async () => {
        setGenerating(true);
        try {
            const res = await fetch("/api/admin/generate-time-logs", {
                method: "POST",
                body: JSON.stringify({ date: new Date() }), // Generate for today
                headers: { "Content-Type": "application/json" }
            });
            const data = await res.json();
            if (res.ok) {
                toast.success(data.message);
            }
            else {
                toast.error(data.message || "Failed to generate logs");
            }
        }
        catch (error) {
            toast.error("Error generating logs");
        }
        finally {
            setGenerating(false);
        }
    };
    return (<Card>
        <CardHeader>
            <div className="flex items-center justify-between">
                <div>
                    <CardTitle>Time & Billing Configuration</CardTitle>
                    <CardDescription>Configure working hours, overtime rules, and billing multipliers.</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                    <Dialog open={missingLogsOpen} onOpenChange={setMissingLogsOpen}>
                        <DialogTrigger asChild>
                            <Button variant="secondary" size="sm">
                                <CalendarPlus className="mr-2 h-4 w-4" />
                                Generate Missing Logs
                            </Button>
                        </DialogTrigger>
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>Generate Missing Logs</DialogTitle>
                                <DialogDescription>
                                    Select an assignment to automatically calculate and generate all missing daily time logs for all its blocks up to today.
                                    This will not create duplicate logs.
                                </DialogDescription>
                            </DialogHeader>
                            <div className="space-y-4 py-4">
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                        <Label className="text-sm font-semibold">Select Assignments</Label>
                                        <span className="text-xs text-muted-foreground">{selectedAssignmentIds.length} selected</span>
                                    </div>
                                    <div className="flex items-center gap-4 mb-2">
                                        <input
                                            type="text"
                                            placeholder="Search assignments..."
                                            value={searchQuery}
                                            onChange={(e) => setSearchQuery(e.target.value)}
                                            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const filteredIds = filteredAssignments.map(a => a.id.toString());
                                                const allFilteredSelected = filteredIds.every(id => selectedAssignmentIds.includes(id));
                                                if (allFilteredSelected) {
                                                    setSelectedAssignmentIds(selectedAssignmentIds.filter(id => !filteredIds.includes(id)));
                                                } else {
                                                    setSelectedAssignmentIds(Array.from(new Set([...selectedAssignmentIds, ...filteredIds])));
                                                }
                                            }}
                                            className="text-xs text-primary hover:underline font-semibold whitespace-nowrap"
                                        >
                                            {filteredAssignments.map(a => a.id.toString()).every(id => selectedAssignmentIds.includes(id)) ? "Deselect All" : "Select All"}
                                        </button>
                                    </div>
                                    <div className="border border-border rounded-lg p-2.5 max-h-[220px] overflow-y-auto space-y-1 bg-card">
                                        {filteredAssignments.length === 0 && (
                                            <p className="text-xs text-muted-foreground text-center py-4">No active or completed assignments found.</p>
                                        )}
                                        {filteredAssignments.map(a => {
                                            const isChecked = selectedAssignmentIds.includes(a.id.toString());
                                            const customerText = a.isInternal ? "Internal Operations" : (a.customer?.companyName || "Customer Project");
                                            const projectText = (!a.isInternal && a.project?.name) ? ` (${a.project.name})` : "";
                                            const labelText = `${a.assignmentCode} — ${customerText}${projectText}`;
                                            return (
                                                <label key={a.id} className="flex items-start gap-2.5 px-2.5 py-2 rounded-md hover:bg-muted/50 cursor-pointer text-xs font-medium text-foreground transition-colors">
                                                    <input
                                                        type="checkbox"
                                                        checked={isChecked}
                                                        onChange={() => {
                                                            if (isChecked) {
                                                                setSelectedAssignmentIds(selectedAssignmentIds.filter(id => id !== a.id.toString()));
                                                            } else {
                                                                setSelectedAssignmentIds([...selectedAssignmentIds, a.id.toString()]);
                                                            }
                                                        }}
                                                        className="mt-0.5 rounded border-input text-primary focus:ring-primary"
                                                    />
                                                    <span className="whitespace-normal break-words flex-1 leading-normal">{labelText}</span>
                                                </label>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                            <DialogFooter>
                                <Button variant="outline" onClick={() => {
                                    setMissingLogsOpen(false);
                                    setSelectedAssignmentIds([]);
                                    setSearchQuery("");
                                }}>Cancel</Button>
                                <Button onClick={handleMissingLogsSubmit} disabled={generatingMissing || selectedAssignmentIds.length === 0}>
                                    {generatingMissing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : "Generate"}
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>

                    <Button variant="outline" size="sm" onClick={handleGenerateLogs} disabled={generating || !autoDailyEnabled} className={!autoDailyEnabled ? "opacity-60" : ""}>
                        {generating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : !autoDailyEnabled ? <Lock className="mr-2 h-4 w-4" /> : <Play className="mr-2 h-4 w-4" />}
                        Run Auto-Generation (Today)
                    </Button>
                </div>
            </div>
        </CardHeader>
        <CardContent>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="space-y-2">
                        <Label htmlFor="fullDayHours">Standard Full Day (Hours)</Label>
                        <Input id="fullDayHours" type="number" step="0.5" min={0.5} max={24} {...register("fullDayHours", { required: "Standard full day hours is required", valueAsNumber: true, min: { value: 0.5, message: "Must be greater than 0" }, max: { value: 24, message: "Must be at most 24" }, onChange: (e) => {
                            // Raising/lowering the Full Day moves "OT starts after" with it when it used to be the same
                            // number - otherwise a 10h day silently books 2 unplanned overtime hours every day.
                            const next = Number(e.target.value);
                            if (!(next > 0)) return;
                            if (Number(getValues("overtimeStartsAfter")) === lastFullDay.current) {
                                setValue("overtimeStartsAfter", next, { shouldDirty: true, shouldValidate: true });
                            }
                            lastFullDay.current = next;
                        } })} />
                        {errors.fullDayHours && <p className="text-xs text-destructive">{errors.fullDayHours.message}</p>}
                        <p className="text-xs text-muted-foreground">Standard working hours per day</p>
                    </div>

                    <div className="space-y-2">
                        <Label htmlFor="overtimeStartsAfter">Overtime Starts After (Hours)</Label>
                        <Input id="overtimeStartsAfter" type="number" step="0.5" min={0.5} max={24} {...register("overtimeStartsAfter", { required: "Overtime start hours is required", valueAsNumber: true, min: { value: 0.5, message: "Must be greater than 0" }, max: { value: 24, message: "Must be at most 24" } })} />
                        {errors.overtimeStartsAfter && <p className="text-xs text-destructive">{errors.overtimeStartsAfter.message}</p>}
                        <p className="text-xs text-muted-foreground">Hours after which overtime rates apply</p>
                        {otBeforeFullDay && (
                            <div role="alert" className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-500/10 dark:border-amber-500/30 p-2 text-xs text-amber-800 dark:text-amber-300">
                                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                                <span>Overtime starts after {watchedOtStarts}h, which is before the {watchedFullDay}h full day. Operator hours between {watchedOtStarts}h and {watchedFullDay}h will be billed as overtime every day, even with no planned overtime. Set both to the same value unless that is intended.</span>
                            </div>
                        )}
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="space-y-2">
                        <Label htmlFor="overtimeMultiplier">Overtime Multiplier</Label>
                        <Input id="overtimeMultiplier" type="number" step="0.1" min={1} max={10} {...register("overtimeMultiplier", { required: "Overtime multiplier is required", valueAsNumber: true, min: { value: 1, message: "Must be at least 1" }, max: { value: 10, message: "Must be at most 10" } })} />
                        {errors.overtimeMultiplier && <p className="text-xs text-destructive">{errors.overtimeMultiplier.message}</p>}
                        <div className="text-xs text-muted-foreground">e.g. 1.5x regular rate</div>
                    </div>

                    <div className="space-y-2">
                        <Label htmlFor="holidayMultiplier">Holiday Multiplier</Label>
                        <Input id="holidayMultiplier" type="number" step="0.1" min={1} max={10} {...register("holidayMultiplier", { required: "Holiday multiplier is required", valueAsNumber: true, min: { value: 1, message: "Must be at least 1" }, max: { value: 10, message: "Must be at most 10" } })} />
                        {errors.holidayMultiplier && <p className="text-xs text-destructive">{errors.holidayMultiplier.message}</p>}
                        <div className="text-xs text-muted-foreground">e.g. 2.0x regular rate</div>
                    </div>
                </div>

                <div className="space-y-2 max-w-md">
                    <Label htmlFor="weekendTreatedAs">Weekend Treated As</Label>
                    <Controller name="weekendTreatedAs" control={control} render={({ field }) => (<Select onValueChange={field.onChange} value={field.value}>
                        <SelectTrigger>
                            <SelectValue placeholder="Select rule" />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="NORMAL">Normal Day (1.0x)</SelectItem>
                            <SelectItem value="OVERTIME">Overtime Rule</SelectItem>
                            <SelectItem value="HOLIDAY">Holiday Rule</SelectItem>
                        </SelectContent>
                    </Select>)} />
                    <p className="text-xs text-muted-foreground">Determines which multiplier applies on weekends. Note: Weekend days are defined in Localization settings.</p>
                </div>

                <div className="space-y-2 max-w-md">
                    <Label htmlFor="monthlyRateBasis">Monthly Rate Basis</Label>
                    <Controller name="monthlyRateBasis" control={control} render={({ field }) => (<Select onValueChange={field.onChange} value={field.value}>
                        <SelectTrigger id="monthlyRateBasis">
                            <SelectValue placeholder="Select basis" />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="FIXED_30">Fixed 30 days (rate / 30)</SelectItem>
                            <SelectItem value="CALENDAR_MONTH">Calendar month (rate / days in that month)</SelectItem>
                        </SelectContent>
                    </Select>)} />
                    <p className="text-xs text-muted-foreground">How a vehicle's MONTHLY rent is turned into a daily and hourly rate. "Fixed 30 days" divides by 30 in every month; "Calendar month" divides by the number of days in the month of each log (28-31). Each timesheet keeps the basis it was generated with, so changing this never re-prices existing timesheets or invoices.</p>
                </div>

                <div className="flex justify-end gap-4 pt-4">
                    <Button type="submit" disabled={isSubmitting}>
                        {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        {isDirty ? "Save Changes" : "Saved"}
                    </Button>
                </div>
            </form>
        </CardContent>
    </Card>);
}
