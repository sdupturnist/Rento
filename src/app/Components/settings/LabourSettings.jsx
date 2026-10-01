"use client";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Badge } from "@/app/Components/ui/badge";
import { Button } from "@/app/Components/ui/button";
import { Switch } from "@/app/Components/ui/switch";
import { Label } from "@/app/Components/ui/label";
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
    AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/app/Components/ui/alert-dialog";
import { CodePrefixSettings } from "./CodePrefixSettings";

const ENDPOINT = "/api/settings/master/labour-settings";

export function LabourSettings() {
    const [savedMode, setSavedMode] = useState("QUANTITY");
    const [mode, setMode] = useState("QUANTITY");
    const [otEnabled, setOtEnabled] = useState(true);
    const [savedOt, setSavedOt] = useState(true);
    const [saving, setSaving] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);

    useEffect(() => {
        fetch(ENDPOINT)
            .then((r) => r.json())
            .then((d) => {
                const m = d.labourMode === "PERSON" ? "PERSON" : "QUANTITY";
                setMode(m); setSavedMode(m);
                const ot = d.labourOtEnabled !== false;
                setOtEnabled(ot); setSavedOt(ot);
            })
            .catch(() => {});
    }, []);

    const dirty = mode !== savedMode || (mode === "PERSON" && otEnabled !== savedOt);

    const save = async () => {
        setSaving(true);
        try {
            const res = await fetch(ENDPOINT, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ labourMode: mode, labourOtEnabled: otEnabled }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || "Failed to save");
            setSavedMode(mode); setSavedOt(otEnabled);
            // Let the settings page show/hide the Labour master-data tab without a reload.
            window.dispatchEvent(new CustomEvent("labour-mode-changed", { detail: { labourMode: mode } }));
            toast.success("Labour mode saved");
            if (data.otherModeActiveBlocks > 0) {
                toast.warning(`${data.otherModeActiveBlocks} active assignment block(s) still use the previous labour mode. They keep their original calculation.`);
            }
        } catch (e) {
            toast.error(e.message);
        } finally {
            setSaving(false);
            setConfirmOpen(false);
        }
    };

    const onSaveClick = () => (mode !== savedMode ? setConfirmOpen(true) : save());

    const ModeCard = ({ value, title, children }) => {
        const selected = mode === value;
        return (
            <button
                type="button"
                onClick={() => setMode(value)}
                className={`flex-1 rounded-lg border p-4 text-left transition ${selected ? "border-green-600 bg-green-50/50 dark:bg-green-900/10" : "border-input bg-muted/30 hover:bg-muted/50"}`}
            >
                <div className="flex items-center justify-between mb-1">
                    <span className="text-sm font-medium">{title}</span>
                    {savedMode === value && <Badge className="bg-green-600">Active</Badge>}
                    {savedMode !== value && selected && <Badge variant="secondary">Selected</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">{children}</p>
            </button>
        );
    };

    return (
        <div className="space-y-6">
            <div>
                <h3 className="text-lg font-medium">Labour Settings</h3>
                <p className="text-sm text-muted-foreground">
                    Configure how labour is tracked and the auto-generated code format.
                </p>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle>Labour Code Format</CardTitle>
                    <CardDescription>
                        Each labour record is assigned a sequential code (e.g., LAB-1001).
                        Configure the prefix and numbering here.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <CodePrefixSettings apiEndpoint={ENDPOINT} label="Labour code" />
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>Labour Mode</CardTitle>
                    <CardDescription>
                        Controls how labour deployment is tracked across the system. Existing records keep the
                        mode they were created in; only records of the active mode are shown.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="flex flex-col sm:flex-row items-stretch gap-4">
                        <ModeCard value="QUANTITY" title="Quantity Mode">
                            Labour is deployed as a quantity (e.g., 8 General Labourers/day). No individual
                            tracking, no OT. Daily time logs record qty only.
                        </ModeCard>
                        <ModeCard value="PERSON" title="Person Mode">
                            Each labourer is an individual with nationality, phone, documents and an hourly rate.
                            Booked, logged, timesheeted and invoiced by hours, exactly like operators.
                        </ModeCard>
                    </div>

                    {mode === "PERSON" && (
                        <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
                            <div className="space-y-1">
                                <Label htmlFor="labour-ot">Enable Overtime (OT)</Label>
                                <p className="text-xs text-muted-foreground">
                                    On: hours beyond the daily limit are billed at the overtime multiplier, like operators.
                                    Off: all worked hours are billed at the normal hourly rate. Holiday hours still
                                    use the holiday multiplier.
                                </p>
                            </div>
                            <Switch id="labour-ot" checked={otEnabled} onCheckedChange={setOtEnabled} />
                        </div>
                    )}

                    <Button onClick={onSaveClick} disabled={!dirty || saving}>
                        {saving ? "Saving..." : "Save Labour Mode"}
                    </Button>
                </CardContent>
            </Card>

            <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Switch to {mode === "PERSON" ? "Person" : "Quantity"} mode?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Labour records, assignments, time logs, timesheets and invoices created in the other mode
                            are kept and keep their original calculation, but they are hidden from the lists while
                            this mode is active.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={save}>Switch Mode</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}
