"use client";
import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Label } from "@/app/Components/ui/label";
import { Input } from "@/app/Components/ui/input";
import { Button } from "@/app/Components/ui/button";
import { Switch } from "@/app/Components/ui/switch";
import { Textarea } from "@/app/Components/ui/textarea";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Separator } from "@/app/Components/ui/separator";

const defaults = {
    codePrefix: "QUO",
    startingNumber: 1,
    numberPadding: 5,
    defaultValidityDays: 30,
    defaultTerms: "",
    defaultShowOperatorInPdf: false,
    defaultGroupDetourInPdf: false,
    defaultShowInDaysInPdf: false,
    defaultShowNarrationInPdf: true,
};

export function QuoteSettings({ onDirtyStateChange }) {
    const [originalSettings, setOriginalSettings] = useState(null);
    const [settings, setSettings] = useState(defaults);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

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
            const response = await fetch("/api/settings/quote");
            if (response.ok) {
                const data = await response.json();
                setSettings(data);
                setOriginalSettings(data);
            }
        } catch (error) {
            console.error("Failed to load quote settings", error);
            toast.error("Failed to load quote settings");
        } finally {
            setLoading(false);
        }
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            const response = await fetch("/api/settings/quote", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(settings),
            });
            if (response.ok) {
                const updated = await response.json();
                setSettings(updated);
                setOriginalSettings(updated);
                toast.success("Quote settings updated successfully");
            } else {
                throw new Error("Failed to update");
            }
        } catch (error) {
            console.error("Failed to save settings", error);
            toast.error("Failed to save quote settings");
        } finally {
            setSaving(false);
        }
    };

    if (loading) return <div>Loading settings...</div>;
    const isDirty = JSON.stringify(settings) !== JSON.stringify(originalSettings);

    return (<Card>
        <CardHeader>
            <CardTitle>Quote Configuration</CardTitle>
            <CardDescription>
                Configure quotation numbering, validity, and default terms.
            </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                    <Label htmlFor="prefix">Prefix</Label>
                    <Input id="prefix" value={settings.codePrefix} onChange={(e) => setSettings({ ...settings, codePrefix: e.target.value })} placeholder="QUO" />
                    <p className="text-xs text-muted-foreground">e.g., QUO</p>
                </div>
                <div className="space-y-2">
                    <Label htmlFor="start">Starting Number</Label>
                    <Input id="start" type="number" min={1} value={settings.startingNumber} onChange={(e) => setSettings({ ...settings, startingNumber: parseInt(e.target.value) })} />
                    <p className="text-xs text-muted-foreground">e.g., 1</p>
                </div>
                <div className="space-y-2">
                    <Label htmlFor="padding">Padding</Label>
                    <Input id="padding" type="number" min={2} max={10} value={settings.numberPadding} onChange={(e) => setSettings({ ...settings, numberPadding: parseInt(e.target.value) })} />
                    <p className="text-xs text-muted-foreground">Digits (e.g., 5 for 00001)</p>
                </div>
            </div>
            <div className="bg-muted p-4 rounded-md">
                <p className="text-sm text-muted-foreground">Preview: <span className="font-mono font-medium text-foreground">{settings.codePrefix}-{String(settings.startingNumber).padStart(Number(settings.numberPadding), '0')}</span></p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                    <Label htmlFor="validityDays">Default Validity (Days)</Label>
                    <Input id="validityDays" type="number" min={0} value={settings.defaultValidityDays} onChange={(e) => setSettings({ ...settings, defaultValidityDays: parseInt(e.target.value) })} />
                    <p className="text-xs text-muted-foreground">Default number of days a new quote (or revision) stays valid.</p>
                </div>
            </div>

            <div className="space-y-2">
                <Label htmlFor="defaultTerms">Default Terms & Conditions</Label>
                <Textarea id="defaultTerms" rows={3} className="resize-none font-sans" value={settings.defaultTerms || ""} onChange={(e) => setSettings({ ...settings, defaultTerms: e.target.value })} placeholder="e.g. 50% advance payment, balance on completion." />
                <p className="text-xs text-muted-foreground">Pre-fills the Terms field on a new quote — still editable per quote.</p>
            </div>

            <Separator />

            <div className="space-y-4">
                <h3 className="text-lg font-medium">PDF Display Defaults</h3>
                <p className="text-sm text-muted-foreground -mt-2">
                    Default state for the PDF checkboxes when a new quote is created. Each quote can still be toggled individually afterward — this only sets the starting point.
                </p>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Show Operator in PDF</Label>
                        <p className="text-sm text-muted-foreground">
                            Default for new quotes: show a vehicle line's attached operator rate as its own breakdown instead of a combined rate.
                        </p>
                    </div>
                    <Switch checked={settings.defaultShowOperatorInPdf} onCheckedChange={(checked) => setSettings({ ...settings, defaultShowOperatorInPdf: checked })} />
                </div>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Group Detour Service in PDF</Label>
                        <p className="text-sm text-muted-foreground">
                            Default for new quotes: collapse non-bundled detour service lines into one summary line (detour name only).
                        </p>
                    </div>
                    <Switch checked={settings.defaultGroupDetourInPdf} onCheckedChange={(checked) => setSettings({ ...settings, defaultGroupDetourInPdf: checked })} />
                </div>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Show in Days</Label>
                        <p className="text-sm text-muted-foreground">
                            Default for new quotes: display hourly-billed lines as an equivalent number of days instead of hours.
                        </p>
                    </div>
                    <Switch checked={settings.defaultShowInDaysInPdf} onCheckedChange={(checked) => setSettings({ ...settings, defaultShowInDaysInPdf: checked })} />
                </div>

                <div className="flex items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                        <Label className="text-base">Show Narration</Label>
                        <p className="text-sm text-muted-foreground">
                            Default for new quotes: print each line's narration (description) underneath it, when set.
                        </p>
                    </div>
                    <Switch checked={settings.defaultShowNarrationInPdf} onCheckedChange={(checked) => setSettings({ ...settings, defaultShowNarrationInPdf: checked })} />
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
