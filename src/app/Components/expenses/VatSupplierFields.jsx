"use client";
import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Percent } from "lucide-react";
import { FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/app/Components/ui/form";
import { Input } from "@/app/Components/ui/input";
import { Switch } from "@/app/Components/ui/switch";
import { Button } from "@/app/Components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { FormCard } from "@/app/Components/ui/form-card";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { useSettings } from "@/app/Components/providers/SettingsProvider";
import { useOwnerModule } from "@/app/Components/owner-payouts/useOwnerModule";

const NONE = "none";
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const fmt = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Supplier + VAT section shared by the expense and maintenance forms. `amount` is always the net (ex-VAT) figure.
// Behaviour mirrors SalesERP: the VAT block exists only while company VAT is on; the rate is NOT editable here, it comes from
// Settings > Company > Tax / VAT (a record that already carries VAT keeps the rate it was recorded with);
// VAT is computed from the amount until the user types a VAT amount by hand (then "Reset" restores the computed one);
// a category's "VAT by default" pre-ticks the switch until the user touches it.
// RHF fields it owns: supplierId, supplierName, supplierTrn, vatApplicable, vatPercentage, vatAmount.
// Optional supplier-picker rules (used by the maintenance form): `onlySuppliers` = list only suppliers that are NOT vehicle owners
// (an own vehicle is serviced by an outside workshop / vendor, never by another vehicle's owner); `ownerSupplierId` = the selected
// third-party vehicle's owner, pre-selected until the user picks someone else (a third-party vehicle lists everyone).
export function VatSupplierFields({ form, vatDefault = false, isEdit = false, onlySuppliers = false, ownerSupplierId = null }) {
    const { settings, currencySymbol } = useSettings();
    const vatEnabled = !!settings?.enableVat;
    const companyRate = Number(settings?.vatPercentage ?? 5);
    // Owners & Suppliers is optional: without it there is no supplier list, so only the typed name and TRN are offered.
    const { enabled: ownersEnabled } = useOwnerModule();

    const { data } = useQuery({
        queryKey: ["suppliers", "lookup"],
        queryFn: async () => { const r = await fetch("/api/suppliers/lookup"); return r.ok ? r.json() : { suppliers: [] }; },
        staleTime: 60 * 1000,
        enabled: ownersEnabled,
    });
    const suppliers = useMemo(() => data?.suppliers || [], [data]);
    const pickable = useMemo(() => (onlySuppliers ? suppliers.filter((x) => !x.isVehicleOwner) : suppliers), [suppliers, onlySuppliers]);

    const amount = Number(form.watch("amount")) || 0;
    const applicable = !!form.watch("vatApplicable");
    const rate = form.watch("vatPercentage");
    const vatAmount = form.watch("vatAmount");
    const computed = round2((amount * (Number(rate) || 0)) / 100);

    // In edit mode a stored VAT that differs from the computed one was entered by hand: keep it.
    const manual = useRef(isEdit && applicable && vatAmount !== "" && round2(vatAmount) !== computed);
    const touched = useRef(isEdit);

    useEffect(() => {
        if (!vatEnabled || !applicable || manual.current) return;
        const next = computed.toFixed(2);
        if (form.getValues("vatAmount") !== next) form.setValue("vatAmount", next, { shouldDirty: true });
    }, [vatEnabled, applicable, computed, form]);

    useEffect(() => {
        if (!vatEnabled || touched.current) return;
        if (form.getValues("vatApplicable") !== vatDefault) {
            form.setValue("vatApplicable", vatDefault);
            if (vatDefault && !form.getValues("vatPercentage")) form.setValue("vatPercentage", String(companyRate));
        }
    }, [vatDefault, vatEnabled, companyRate, form]);

    // New record: the displayed rate is the company rate (an edited record keeps the stored one).
    useEffect(() => {
        if (!vatEnabled || !applicable || isEdit) return;
        if (String(form.getValues("vatPercentage")) !== String(companyRate)) form.setValue("vatPercentage", String(companyRate));
    }, [vatEnabled, applicable, isEdit, companyRate, form]);

    // Third-party vehicle: pre-select the vehicle's owner as the supplier (the user can change it). Own vehicle: no picker, so a
    // supplier that was only auto-filled from a previous vehicle is cleared; anything the user typed or picked is kept.
    const autoFilled = useRef(false);
    useEffect(() => {
        // Deferred a tick: when the picker has just mounted, its option list is not registered yet and the Radix Select would
        // bounce an unknown value back to "None" (clearing the pre-selected owner). Waiting lets the options register first.
        const timer = setTimeout(() => {
            if (!ownersEnabled) return;
            const current = form.getValues("supplierId");
            if (ownerSupplierId) {
                if (!suppliers.length) return;
                if ((!current || autoFilled.current) && String(current) !== String(ownerSupplierId)) {
                    const s = suppliers.find((x) => x.id === Number(ownerSupplierId));
                    if (!s) return;
                    autoFilled.current = true;
                    form.setValue("supplierId", String(s.id), { shouldDirty: true });
                    form.setValue("supplierName", s.company || s.name, { shouldDirty: true });
                    form.setValue("supplierTrn", s.trn || "", { shouldDirty: true });
                }
            } else if (autoFilled.current) {
                // switched away from a third-party vehicle: drop the owner that was only auto-filled
                autoFilled.current = false;
                form.setValue("supplierId", "", { shouldDirty: true });
                form.setValue("supplierName", "", { shouldDirty: true });
                form.setValue("supplierTrn", "", { shouldDirty: true });
            } else if (onlySuppliers && current && suppliers.length) {
                // an own vehicle cannot keep a vehicle owner picked earlier: drop the link, keep any typed name / TRN
                const picked = suppliers.find((x) => x.id === Number(current));
                if (picked?.isVehicleOwner) form.setValue("supplierId", "", { shouldDirty: true });
            }
        }, 60);
        return () => clearTimeout(timer);
    }, [ownersEnabled, onlySuppliers, ownerSupplierId, suppliers, form]);

    const toggleVat = (on) => {
        touched.current = true;
        manual.current = false;
        form.setValue("vatApplicable", on, { shouldDirty: true });
        if (on) {
            if (!form.getValues("vatPercentage")) form.setValue("vatPercentage", String(companyRate));
        } else {
            form.setValue("vatAmount", "");
        }
    };

    const pickSupplier = (value) => {
        if (value === NONE) { autoFilled.current = false; form.setValue("supplierId", "", { shouldDirty: true }); return; }
        const s = suppliers.find((x) => String(x.id) === value);
        autoFilled.current = false; // the user chose: never overwrite it
        form.setValue("supplierId", value, { shouldDirty: true });
        if (s) {
            form.setValue("supplierName", s.company || s.name, { shouldDirty: true });
            form.setValue("supplierTrn", s.trn || "", { shouldDirty: true });
        }
    };

    const vat = applicable ? Number(vatAmount) || 0 : 0;
    return (
        <FormCard title="Supplier & VAT" description="Who was paid, and the VAT on the bill" icon={Percent}>
            <div className="grid gap-6">
                {ownersEnabled && <FormField control={form.control} name="supplierId" render={({ field }) => (
                    <FormItem>
                        <FormLabel>{ownerSupplierId ? "Supplier / vehicle owner (Optional)" : "Supplier (Optional)"}</FormLabel>
                        <Select value={field.value ? String(field.value) : NONE} onValueChange={pickSupplier}>
                            <FormControl><SelectTrigger className="w-full"><SelectValue placeholder="Select supplier" /></SelectTrigger></FormControl>
                            <SelectContent>
                                <SelectItem value={NONE}>None / one-off supplier (type below)</SelectItem>
                                {pickable.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.supplierCode} - {s.name}</SelectItem>)}
                            </SelectContent>
                        </Select>
                        <FormDescription>{ownerSupplierId ? "The vehicle's owner is pre-selected; choose someone else if another supplier did the work." : onlySuppliers ? "A workshop or vendor from Owners & Suppliers, or leave it and type the name and TRN below." : "Any supplier from Owners & Suppliers: a workshop, a vendor or a vehicle owner."}</FormDescription>
                        <FormMessage />
                    </FormItem>
                )} />}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    <FormField control={form.control} name="supplierName" render={({ field }) => (
                        <FormItem>
                            <FormLabel>Supplier name</FormLabel>
                            <FormControl><Input {...field} value={field.value ?? ""} maxLength={191} /></FormControl>
                            <FormMessage />
                        </FormItem>
                    )} />
                    <FormField control={form.control} name="supplierTrn" render={({ field }) => (
                        <FormItem>
                            <FormLabel>Supplier TRN</FormLabel>
                            <FormControl><Input {...field} value={field.value ?? ""} maxLength={64} /></FormControl>
                            <FormDescription>Needed to claim input VAT.</FormDescription>
                            <FormMessage />
                        </FormItem>
                    )} />
                </div>

                {vatEnabled ? (
                    <div className="space-y-4 border-t pt-4">
                        <FormField control={form.control} name="vatApplicable" render={({ field }) => (
                            <FormItem className="flex items-center justify-between rounded-lg border p-3">
                                <div>
                                    <FormLabel>VAT applicable</FormLabel>
                                    <FormDescription>The amount entered above is the net amount, excluding VAT.</FormDescription>
                                </div>
                                <FormControl><Switch checked={!!field.value} onCheckedChange={toggleVat} /></FormControl>
                            </FormItem>
                        )} />
                        {applicable && (
                            <>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                                    <FormItem>
                                        <FormLabel>VAT rate</FormLabel>
                                        <div className="flex h-10 items-center rounded-md border bg-slate-50 dark:bg-slate-900/50 px-3 text-sm">{Number(rate) || 0}%</div>
                                        <FormDescription>From Settings &gt; Company &gt; Tax / VAT.</FormDescription>
                                    </FormItem>
                                    <FormField control={form.control} name="vatAmount" render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>VAT amount</FormLabel>
                                            <div className="flex gap-2">
                                                <FormControl>
                                                    <Input type="number" min="0" step="0.01" {...field} value={field.value ?? ""}
                                                        onChange={(e) => { manual.current = true; field.onChange(e.target.value); }} />
                                                </FormControl>
                                                {manual.current && round2(vatAmount) !== computed && (
                                                    <Button type="button" variant="outline" onClick={() => { manual.current = false; form.setValue("vatAmount", computed.toFixed(2), { shouldDirty: true }); }}>Reset</Button>
                                                )}
                                            </div>
                                            <FormDescription>Edit it if the supplier's bill rounds differently.</FormDescription>
                                            <FormMessage />
                                        </FormItem>
                                    )} />
                                </div>
                                <div className="rounded-lg bg-slate-50 dark:bg-slate-900/50 border p-3 text-sm space-y-1">
                                    <div className="flex justify-between"><span>Amount (excl. VAT)</span><span className="inline-flex items-center gap-1"><CurrencySymbol symbol={currencySymbol} />{fmt(amount)}</span></div>
                                    <div className="flex justify-between"><span>VAT ({Number(rate) || 0}%)</span><span className="inline-flex items-center gap-1"><CurrencySymbol symbol={currencySymbol} />{fmt(vat)}</span></div>
                                    <div className="flex justify-between font-semibold border-t pt-1"><span>Total (incl. VAT)</span><span className="inline-flex items-center gap-1"><CurrencySymbol symbol={currencySymbol} />{fmt(amount + vat)}</span></div>
                                </div>
                            </>
                        )}
                    </div>
                ) : (
                    <p className="text-xs text-muted-foreground border-t pt-4">VAT is switched off for this company. Turn it on in Settings &gt; Company &gt; Tax / VAT to record VAT on purchases.</p>
                )}
            </div>
        </FormCard>
    );
}
