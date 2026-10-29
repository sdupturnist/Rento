"use client";
import { useEffect, useState } from "react";
import { Loader2, Truck } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Switch } from "@/app/Components/ui/switch";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { api, Field, SelectField, METHOD_LABELS } from "@/app/Components/owner-payouts/shared";

const CODE_LABELS = { supplier: "Owner / supplier code", statement: "Owner statement code", payout: "Owner payout code" };

export function ThirdPartySettings({ onDirtyStateChange }) {
    const { can } = usePermissions();
    const canEdit = can("Settings", "Edit");
    const [data, setData] = useState(null);
    const [saved, setSaved] = useState(null);
    const [saving, setSaving] = useState(false);
    const queryClient = useQueryClient();

    useEffect(() => {
        api("/api/settings/third-party").then((d) => { setData(d); setSaved(JSON.stringify(d)); }).catch((e) => toast.error(e.message));
    }, []);
    const dirty = !!data && JSON.stringify(data) !== saved;
    useEffect(() => { onDirtyStateChange?.(dirty); }, [dirty, onDirtyStateChange]);
    useEffect(() => () => onDirtyStateChange?.(false), [onDirtyStateChange]);

    if (!data) return <div className="flex justify-center p-8"><Loader2 className="h-6 w-6 animate-spin" /></div>;
    const set = (patch) => setData((d) => ({ ...d, ...patch }));
    const setCode = (key, patch) => setData((d) => ({ ...d, codes: { ...d.codes, [key]: { ...d.codes[key], ...patch } } }));

    const save = async () => {
        setSaving(true);
        try {
            const d = await api("/api/settings/third-party", { method: "POST", body: data });
            setData(d); setSaved(JSON.stringify(d)); toast.success("Settings saved");
            queryClient.invalidateQueries({ queryKey: ["owner-module"] }); // menus and forms pick up the switch straight away
        } catch (e) { toast.error(e.message); } finally { setSaving(false); }
    };

    return (
        <div className="space-y-6">
            <Card>
                <CardContent className="pt-6">
                    <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
                        <div>
                            <p className="font-medium">Enable owner management and payouts</p>
                            <p className="text-xs text-muted-foreground mt-1">
                                On: Owners &amp; Suppliers and Owner Payouts menus, an owner dropdown on third-party vehicles, and a supplier dropdown on expenses and maintenance.
                                Off: a third-party vehicle just has plain owner text fields, as before.
                            </p>
                        </div>
                        <Switch checked={!!data.ownersEnabled} onCheckedChange={(v) => set({ ownersEnabled: v })} disabled={!canEdit} />
                    </div>
                </CardContent>
            </Card>
            {data.ownersEnabled && (<>
            <Card>
                <CardHeader>
                    <CardTitle className="text-base sm:text-lg font-bold flex items-center gap-2.5">
                        <div className="p-1.5 rounded-lg bg-[#fec63b] text-white shrink-0 flex items-center justify-center shadow-sm"><Truck className="h-4 w-4" /></div>
                        <span>Third-Party Vehicle Payout (Default)</span>
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Field label="Default method">
                            <SelectField value={data.defaultMethod} onChange={(v) => set({ defaultMethod: v })} disabled={!canEdit} options={Object.entries(METHOD_LABELS).map(([value, label]) => ({ value, label }))} />
                        </Field>
                        <Field label="Rate type (fixed rate)">
                            <SelectField value={data.defaultRateType} onChange={(v) => set({ defaultRateType: v })} disabled={!canEdit} options={[{ value: "DAILY", label: "Per day (DTL days)" }, { value: "HOURLY", label: "Per hour (worked hours)" }]} />
                        </Field>
                        <Field label="Default rate" hint="Flat: no overtime or weekend multipliers.">
                            <Input type="number" min="0" step="0.01" value={data.defaultRate} onChange={(e) => set({ defaultRate: e.target.value })} disabled={!canEdit} />
                        </Field>
                        <Field label="Default percentage of billed (%)" hint="Of the vehicle's amount on generated timesheets; draft timesheets are excluded.">
                            <Input type="number" min="0" max="100" step="0.01" value={data.defaultPercentage} onChange={(e) => set({ defaultPercentage: e.target.value })} disabled={!canEdit} />
                        </Field>
                        <Field label="Default monthly amount" hint="Per calendar month the vehicle worked; part months are pro-rated (/30 or /days in month, per Time & Billing monthly basis).">
                            <Input type="number" min="0" step="0.01" value={data.defaultMonthlyAmount} onChange={(e) => set({ defaultMonthlyAmount: e.target.value })} disabled={!canEdit} />
                        </Field>
                    </div>
                    <p className="text-xs text-muted-foreground">Resolution order for every field: vehicle override, then owner override, then this default. Operator cost is not part of an owner's payout.</p>
                </CardContent>
            </Card>
            <Card>
                <CardHeader><CardTitle className="text-base font-bold">Document numbering</CardTitle></CardHeader>
                <CardContent className="space-y-4">
                    {Object.entries(CODE_LABELS).map(([key, label]) => (
                        <div key={key} className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
                            <div className="text-sm font-medium sm:pb-2">{label}</div>
                            <Field label="Prefix"><Input value={data.codes[key].codePrefix} onChange={(e) => setCode(key, { codePrefix: e.target.value })} disabled={!canEdit} /></Field>
                            <Field label="Next number"><Input type="number" min="1" value={data.codes[key].startingNumber} onChange={(e) => setCode(key, { startingNumber: e.target.value })} disabled={!canEdit} /></Field>
                            <Field label="Padding"><Input type="number" min="1" max="10" value={data.codes[key].numberPadding} onChange={(e) => setCode(key, { numberPadding: e.target.value })} disabled={!canEdit} /></Field>
                        </div>
                    ))}
                </CardContent>
            </Card>
            </>)}
            <div className="flex justify-end">
                <Button onClick={save} disabled={saving || !canEdit}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{saving ? "Saving..." : dirty ? "Save Changes" : "Saved"}</Button>
            </div>
        </div>
    );
}
