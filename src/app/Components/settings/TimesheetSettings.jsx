"use client";
import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Label } from "@/app/Components/ui/label";
import { Input } from "@/app/Components/ui/input";
import { Button } from "@/app/Components/ui/button";
import { Switch } from "@/app/Components/ui/switch";
import { toast } from "sonner";
import { timesheetSettingsSchema, issuesToFieldErrors, firstIssueMessage, LIMITS } from "@/app/lib/settings-validation";
import { Loader2 } from "lucide-react";
import { Separator } from "@/app/Components/ui/separator";
import { PermissionGate } from "@/app/Components/auth/PermissionGate";
import { PERMISSIONS } from "@/app/lib/permissions-constants";
export function TimesheetSettings({ onDirtyStateChange }) {
    const [originalSettings, setOriginalSettings] = useState(null);
    const [settings, setSettings] = useState({
        codePrefix: "TS",
        startingNumber: 1,
        numberPadding: 5,
        allowRegenerationBeforeInvoice: true,
        lockTimesheetAfterInvoice: true,
        hideCompletedAssignments: false,
        defaultIncludeVehicleDetailsInPdf: false,
        defaultIncludeOperatorInPdf: false,
        defaultIncludeShiftTimeInPdf: true,
        defaultIncludeBilledHoursInPdf: false,
    });
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [fieldErrors, setFieldErrors] = useState({});
    useEffect(() => {
        fetchSettings();
    }, []);
    useEffect(() => {
        if (originalSettings) {
            const isDirty = JSON.stringify(settings) !== JSON.stringify(originalSettings);
            onDirtyStateChange?.(isDirty);
        }
    }, [settings, originalSettings, onDirtyStateChange]);
    const fetchSettings = async () => {
        try {
            const response = await fetch("/api/settings/timesheet");
            if (response.ok) {
                const data = await response.json();
                setSettings(data);
                setOriginalSettings(data);
            }
        }
        catch (error) {
            console.error("Failed to load timesheet settings", error);
            toast.error("Failed to load timesheet settings");
        }
        finally {
            setLoading(false);
        }
    };
    const handleSave = async () => {
        const check = timesheetSettingsSchema.safeParse(settings);
        if (!check.success) {
            setFieldErrors(issuesToFieldErrors(check.error.issues));
            toast.error(firstIssueMessage(check.error.issues));
            return;
        }
        setFieldErrors({});
        setSaving(true);
        try {
            const response = await fetch("/api/settings/timesheet", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(settings),
            });
            if (response.ok) {
                const updated = await response.json();
                setSettings(updated);
                setOriginalSettings(updated);
                toast.success("Timesheet settings updated successfully");
            }
            else {
                const err = await response.json().catch(() => null);
                throw new Error(err?.message || err?.error || "Failed to update");
            }
        }
        catch (error) {
            console.error("Failed to save settings", error);
            toast.error(error?.message && error.message !== "Failed to update" ? error.message : "Failed to save timesheet settings");
        }
        finally {
            setSaving(false);
        }
    };
    if (loading)
        return <div>Loading settings...</div>;
    const isDirty = JSON.stringify(settings) !== JSON.stringify(originalSettings);
    return (<Card>
        <CardHeader>
            <CardTitle>Timesheet Configuration</CardTitle>
            <CardDescription>
                Configure how timesheets are generated and managed.
            </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                    <Label htmlFor="prefix">Prefix</Label>
                    <Input id="prefix" maxLength={LIMITS.prefixMax} aria-invalid={!!fieldErrors.codePrefix} value={settings.codePrefix} onChange={(e) => setSettings({ ...settings, codePrefix: e.target.value })} placeholder="TS" />
                    <p className="text-xs text-muted-foreground">e.g., TS</p>
                    {fieldErrors.codePrefix && <p className="text-xs text-destructive">{fieldErrors.codePrefix}</p>}
                </div>
                <div className="space-y-2">
                    <Label htmlFor="start">Starting Number</Label>
                    <Input id="start" type="number" min={LIMITS.startingMin} max={LIMITS.startingMax} aria-invalid={!!fieldErrors.startingNumber} value={settings.startingNumber ?? ""} onChange={(e) => setSettings({ ...settings, startingNumber: e.target.value })} />
                    <p className="text-xs text-muted-foreground">e.g., 1</p>
                    {fieldErrors.startingNumber && <p className="text-xs text-destructive">{fieldErrors.startingNumber}</p>}
                </div>
                <div className="space-y-2">
                    <Label htmlFor="padding">Padding</Label>
                    <Input id="padding" type="number" min={LIMITS.paddingMin} max={LIMITS.paddingMax} aria-invalid={!!fieldErrors.numberPadding} value={settings.numberPadding ?? ""} onChange={(e) => setSettings({ ...settings, numberPadding: e.target.value })} />
                    <p className="text-xs text-muted-foreground">Digits (e.g., 5 for 00001)</p>
                    {fieldErrors.numberPadding && <p className="text-xs text-destructive">{fieldErrors.numberPadding}</p>}
                </div>
            </div>
            <div className="bg-muted p-4 rounded-md">
                <p className="text-sm text-muted-foreground">Preview: <span className="font-mono font-medium text-foreground">{settings.codePrefix}-{String(settings.startingNumber).padStart(Math.min(Math.max(Number(settings.numberPadding) || 0, 0), LIMITS.paddingMax), '0')}</span></p>
            </div>

            <Separator />

            <div className="space-y-4">
                <h3 className="text-lg font-medium">PDF Display Defaults</h3>
                <p className="text-sm text-muted-foreground -mt-2">
                    Default state for the PDF checkboxes on a timesheet's view page when it's first generated. Each timesheet can still be toggled individually afterward — this only sets the starting point.
                </p>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Include Vehicle Details in PDF</Label>
                        <p className="text-sm text-muted-foreground">
                            Default for new timesheets: include brand, model, and registration alongside the vehicle ID.
                        </p>
                    </div>
                    <Switch checked={settings.defaultIncludeVehicleDetailsInPdf} onCheckedChange={(checked) => setSettings({ ...settings, defaultIncludeVehicleDetailsInPdf: checked })} />
                </div>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Include Operator in PDF</Label>
                        <p className="text-sm text-muted-foreground">
                            Default for new timesheets: show the Operator column in the Detailed view.
                        </p>
                    </div>
                    <Switch checked={settings.defaultIncludeOperatorInPdf} onCheckedChange={(checked) => setSettings({ ...settings, defaultIncludeOperatorInPdf: checked })} />
                </div>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Include Shift Time in PDF</Label>
                        <p className="text-sm text-muted-foreground">
                            Default for new timesheets: show the shift time alongside the date. When off, only the date is shown.
                        </p>
                    </div>
                    <Switch checked={settings.defaultIncludeShiftTimeInPdf} onCheckedChange={(checked) => setSettings({ ...settings, defaultIncludeShiftTimeInPdf: checked })} />
                </div>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Include Billed Hours in PDF</Label>
                        <p className="text-sm text-muted-foreground">
                            Default for new timesheets: when a Daily-billed vehicle bills a full day despite a shorter actual worked day, show the billed hours alongside the real worked hours.
                        </p>
                    </div>
                    <Switch checked={settings.defaultIncludeBilledHoursInPdf} onCheckedChange={(checked) => setSettings({ ...settings, defaultIncludeBilledHoursInPdf: checked })} />
                </div>
            </div>

            <Separator />

            <div className="space-y-4">
                <h3 className="text-lg font-medium">Rules & Restrictions</h3>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Allow Regeneration</Label>
                        <p className="text-sm text-muted-foreground">
                            Allow regenerating timesheets if they haven't been invoiced yet.
                        </p>
                    </div>
                    <Switch checked={settings.allowRegenerationBeforeInvoice} onCheckedChange={(checked) => setSettings({ ...settings, allowRegenerationBeforeInvoice: checked })} />
                </div>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Hide Fully-Completed Assignments</Label>
                        <p className="text-sm text-muted-foreground">
                            In the timesheet generator, once a period is selected, hide assignments whose logs for that period are already fully covered by an existing timesheet. Partially covered assignments still show.
                        </p>
                    </div>
                    <Switch checked={settings.hideCompletedAssignments} onCheckedChange={(checked) => setSettings({ ...settings, hideCompletedAssignments: checked })} />
                </div>

            </div>

            <div className="flex justify-end">
                <Button onClick={handleSave} disabled={!isDirty || saving}>
                    {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {saving ? "Saving..." : isDirty ? "Save Changes" : "Saved"}
                </Button>
            </div>
        </CardContent>
    </Card>);
}
