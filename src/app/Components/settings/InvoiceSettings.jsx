"use client";
import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Label } from "@/app/Components/ui/label";
import { Input } from "@/app/Components/ui/input";
import { Button } from "@/app/Components/ui/button";
import { Switch } from "@/app/Components/ui/switch";
import { toast } from "sonner";
import { invoiceSettingsSchema, issuesToFieldErrors, firstIssueMessage, LIMITS } from "@/app/lib/settings-validation";
import { Loader2 } from "lucide-react";
import { Separator } from "@/app/Components/ui/separator";
import { PermissionGate } from "@/app/Components/auth/PermissionGate";
import { PERMISSIONS } from "@/app/lib/permissions-constants";
export function InvoiceSettings({ onDirtyStateChange }) {
    const [originalSettings, setOriginalSettings] = useState(null);
    const [settings, setSettings] = useState({
        codePrefix: "INV",
        startingNumber: 1,
        numberPadding: 5,
        defaultDueDays: 30,
        showTimesheetReference: true,
        lockTimesheetOnCreate: true,
        defaultShowOperatorInPdf: false,
        defaultGroupDetourInPdf: false,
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
            const response = await fetch("/api/settings/invoice");
            if (response.ok) {
                const data = await response.json();
                setSettings(data);
                setOriginalSettings(data);
            }
        }
        catch (error) {
            console.error("Failed to load invoice settings", error);
            toast.error("Failed to load invoice settings");
        }
        finally {
            setLoading(false);
        }
    };
    const handleSave = async () => {
        const check = invoiceSettingsSchema.safeParse(settings);
        if (!check.success) {
            setFieldErrors(issuesToFieldErrors(check.error.issues));
            toast.error(firstIssueMessage(check.error.issues));
            return;
        }
        setFieldErrors({});
        setSaving(true);
        try {
            const response = await fetch("/api/settings/invoice", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(settings),
            });
            if (response.ok) {
                const updated = await response.json();
                setSettings(updated);
                setOriginalSettings(updated);
                toast.success("Invoice settings updated successfully");
            }
            else {
                const err = await response.json().catch(() => null);
                throw new Error(err?.message || err?.error || "Failed to update");
            }
        }
        catch (error) {
            console.error("Failed to save settings", error);
            toast.error(error?.message && error.message !== "Failed to update" ? error.message : "Failed to save invoice settings");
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
            <CardTitle>Invoice Configuration</CardTitle>
            <CardDescription>
                Configure invoice generation, numbering, and rules.
            </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                    <Label htmlFor="prefix">Prefix</Label>
                    <Input id="prefix" maxLength={LIMITS.prefixMax} aria-invalid={!!fieldErrors.codePrefix} value={settings.codePrefix} onChange={(e) => setSettings({ ...settings, codePrefix: e.target.value })} placeholder="INV" />
                    <p className="text-xs text-muted-foreground">e.g., INV</p>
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
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                    <Label htmlFor="dueDays">Default Due Days</Label>
                    <Input id="dueDays" type="number" min={0} max={LIMITS.dueDaysMax} aria-invalid={!!fieldErrors.defaultDueDays} value={settings.defaultDueDays ?? ""} onChange={(e) => setSettings({ ...settings, defaultDueDays: e.target.value })} />
                    {fieldErrors.defaultDueDays && <p className="text-xs text-destructive">{fieldErrors.defaultDueDays}</p>}
                    <p className="text-xs text-muted-foreground">Default days until payment is due.</p>
                </div>
            </div>

            <Separator />

            <div className="space-y-4">
                <h3 className="text-lg font-medium">PDF Display Defaults</h3>
                <p className="text-sm text-muted-foreground -mt-2">
                    Default state for the PDF checkboxes when a new invoice is created. Each invoice can still be toggled individually afterward — this only sets the starting point.
                </p>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Show Operator in PDF</Label>
                        <p className="text-sm text-muted-foreground">
                            Default for new invoices: show vehicle+operator pairs as separate lines instead of combined.
                        </p>
                    </div>
                    <Switch checked={settings.defaultShowOperatorInPdf} onCheckedChange={(checked) => setSettings({ ...settings, defaultShowOperatorInPdf: checked })} />
                </div>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Group Detour Service in PDF</Label>
                        <p className="text-sm text-muted-foreground">
                            Default for new invoices: collapse non-bundled detour service items into one line (detour name only).
                        </p>
                    </div>
                    <Switch checked={settings.defaultGroupDetourInPdf} onCheckedChange={(checked) => setSettings({ ...settings, defaultGroupDetourInPdf: checked })} />
                </div>
            </div>

            <Separator />

            <div className="space-y-4">
                <h3 className="text-lg font-medium">Rules & Display</h3>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Show Timesheet Reference</Label>
                        <p className="text-sm text-muted-foreground">
                            Display the linked Timesheet ID on the invoice.
                        </p>
                    </div>
                    <Switch checked={settings.showTimesheetReference} onCheckedChange={(checked) => setSettings({ ...settings, showTimesheetReference: checked })} />
                </div>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Lock Timesheet on Creation</Label>
                        <p className="text-sm text-muted-foreground">
                            Automatically lock the timesheet when an invoice is created.
                        </p>
                    </div>
                    <Switch checked={settings.lockTimesheetOnCreate} onCheckedChange={(checked) => setSettings({ ...settings, lockTimesheetOnCreate: checked })} />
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
