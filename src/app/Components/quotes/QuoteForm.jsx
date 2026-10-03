"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Plus, Trash2, Truck, HardHat, Package, Users, Triangle } from "lucide-react";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from "@/app/Components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { Input } from "@/app/Components/ui/input";
import { Button } from "@/app/Components/ui/button";
import { Textarea } from "@/app/Components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/app/Components/ui/card";
import { Checkbox } from "@/app/Components/ui/checkbox";
import { Label } from "@/app/Components/ui/label";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { toast } from "sonner";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";
import { FormCard } from "@/app/Components/ui/form-card";
import { StickyFooter } from "@/app/Components/ui/sticky-footer";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/app/Components/ui/alert-dialog";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { useSettings } from "@/app/Components/providers/SettingsProvider";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { computeQuoteTotals, round2 } from "@/app/lib/quote-helpers";

const RESOURCE_TYPES = [
    { type: "VEHICLE", label: "Vehicle", icon: Truck },
    { type: "OPERATOR", label: "Operator", icon: Users },
    { type: "MATERIAL", label: "Material", icon: Package },
    { type: "LABOUR", label: "Labour", icon: HardHat },
    { type: "DETOUR", label: "Detour Service", icon: Triangle },
];

const quoteSchema = z.object({
    date: z.date({ message: "Quote date is required" }),
    validUntil: z.date().optional().nullable(),
    reference: z.string().optional(),
    subject: z.string().optional(),
    notes: z.string().optional(),
    terms: z.string().optional(),
    discountType: z.enum(["NONE", "PERCENT", "AMOUNT"]).default("NONE"),
    discountValue: z.coerce.number().min(0).optional().default(0),
});

function blankItem(uid, resourceType, genericLabour = false) {
    return {
        _uid: uid, _parentUid: null,
        resourceType,
        vehicleId: null, vehicleModelId: null, operatorId: null, materialId: null, labourTypeId: null, detourTemplateId: null,
        // A quote line is priced by vehicle brand+model and a generic "Operator" —
        // never an exact serialized unit or a named person (see the vehicleId/
        // operatorId comment in quote-schema.js). Description defaults to "Operator"
        // here so the field isn't blank when there's no picker driving it; still
        // freely editable.
        description: resourceType === "OPERATOR" ? "Operator" : (genericLabour ? "Labour" : ""), narration: "",
        // Person-mode labour is quoted like an operator: a generic hourly line, no resource picker.
        unit: (resourceType === "OPERATOR" || genericLabour) ? "HOUR" : "DAY",
        quantity: 1, unitPrice: 0,
        withOperator: false, operatorRate: 0,
        discountType: "NONE", discountValue: 0,
        vatPercentage: 0,
        _rate: null, // cached { hourlyRate, dailyRate, fullDayHours } from resource-rate (MATERIAL/LABOUR/DETOUR only), for unit-switch recompute
        _isDetourHeader: false,
    };
}

function mapInitialItems(items) {
    return (items || []).map((it) => ({
        _uid: it.id, _parentUid: it.parentItemId || null,
        resourceType: it.resourceType,
        vehicleId: it.vehicleId || null, vehicleModelId: it.vehicleModelId || null, operatorId: it.operatorId || null, materialId: it.materialId || null,
        labourTypeId: it.labourTypeId || null, detourTemplateId: it.detourTemplateId || null,
        description: it.description || "", narration: it.narration || "",
        unit: it.unit === "HOUR" ? "HOUR" : "DAY",
        quantity: Number(it.quantity || 0), unitPrice: Number(it.unitPrice || 0),
        withOperator: !!it.withOperator, operatorRate: Number(it.operatorRate || 0),
        discountType: it.discountType || "NONE", discountValue: Number(it.discountValue || 0),
        vatPercentage: Number(it.vatPercentage || 0),
        _rate: null,
        _isDetourHeader: it.resourceType === "DETOUR" && !it.parentItemId && Number(it.quantity || 0) === 0 && Number(it.unitPrice || 0) === 0,
    }));
}

async function fetchJson(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Request failed: ${url}`);
    return res.json();
}

export function QuoteForm({ mode = "create", initialData = null }) {
    const router = useRouter();
    const queryClient = useQueryClient();
    const { currencySymbol } = useSettings();
    const uidCounter = useRef(1);
    const genUid = () => `new-${uidCounter.current++}`;

    const isEditLike = mode === "edit" || mode === "revise";

    const [customerId, setCustomerId] = useState(() => isEditLike && initialData ? String(initialData.customerId || "") : "");
    const [projectId, setProjectId] = useState(() => isEditLike && initialData ? String(initialData.projectId || "") : "");
    const [applyVat, setApplyVat] = useState(() => isEditLike && initialData ? !!initialData.vatEnabled : true);
    const [items, setItems] = useState(() => isEditLike && initialData ? mapInitialItems(initialData.items) : []);
    const [showConfirmDialog, setShowConfirmDialog] = useState(false);

    const form = useForm({
        resolver: zodResolver(quoteSchema),
        defaultValues: isEditLike && initialData ? {
            // A revision is a fresh quote dated today, not a copy of the source's
            // original date/validity window — mirrors the old copy-on-revise behavior.
            date: mode === "revise" ? new Date() : (initialData.date ? new Date(initialData.date) : new Date()),
            validUntil: mode === "revise" ? null : (initialData.validUntil ? new Date(initialData.validUntil) : null),
            reference: initialData.reference || "",
            subject: initialData.subject || "",
            notes: initialData.notes || "",
            terms: initialData.terms || "",
            discountType: initialData.discountType || "NONE",
            discountValue: Number(initialData.discountValue || 0),
        } : {
            date: new Date(),
            validUntil: null,
            reference: "", subject: "", notes: "", terms: "",
            discountType: "NONE", discountValue: 0,
        },
    });

    const { data: customers = [] } = useQuery({ queryKey: ["clients-list-all"], queryFn: () => fetchJson("/api/clients") });
    const { data: projects = [] } = useQuery({
        queryKey: ["projects-by-customer", customerId],
        queryFn: () => fetchJson(`/api/projects?customerId=${customerId}`),
        enabled: !!customerId,
    });
    const { data: companySettings } = useQuery({ queryKey: ["company-settings"], queryFn: () => fetchJson("/api/settings/company") });
    const { data: quoteSettings } = useQuery({
        queryKey: ["quote-settings"],
        queryFn: () => fetchJson("/api/settings/quote"),
    });
    // Vehicles are quoted by brand+model, not an exact serialized unit — see the
    // vehicleId/vehicleModelId comment in quote-schema.js. No equivalent list query
    // for operators: a quote's operator line is always generic ("Operator"), no
    // picker at all.
    const { data: vehicleModels = [] } = useQuery({ queryKey: ["quote-vehicle-models"], queryFn: () => fetchJson("/api/quotes/vehicle-models") });
    const { data: materials = [] } = useQuery({ queryKey: ["materials-list-all"], queryFn: () => fetchJson("/api/materials") });
    // mode=ALL so existing quantity-mode labour lines still resolve after switching to person mode;
    // person records are never offered as a resource (person-mode labour is a generic hourly line).
    const { data: labours = [] } = useQuery({ queryKey: ["labours-list-all"], queryFn: () => fetchJson("/api/labours?mode=ALL") });
    const { data: labourSettings } = useQuery({
        queryKey: ["labour-settings-public"],
        queryFn: () => fetch("/api/labours/settings").then((r) => (r.ok ? r.json() : null)),
        staleTime: 0, refetchOnMount: "always",
    });
    const labourPersonMode = labourSettings?.labourMode === "PERSON";
    const { data: detourTemplates = [] } = useQuery({ queryKey: ["detour-templates-list-all"], queryFn: () => fetchJson("/api/detour-templates") });

    const defaultVatPct = Number(companySettings?.vatPercentage || 0);
    const companyVatEnabled = !!companySettings?.enableVat;

    // Apply the default validity days from quote settings once, when creating.
    const validityInitialized = useRef(false);
    if ((mode === "create" || mode === "revise") && quoteSettings?.defaultValidityDays && !validityInitialized.current && !form.getValues("validUntil")) {
        validityInitialized.current = true;
        const d = new Date();
        d.setDate(d.getDate() + Number(quoteSettings.defaultValidityDays));
        form.setValue("validUntil", d);
        if (quoteSettings.defaultTerms && !form.getValues("terms")) form.setValue("terms", quoteSettings.defaultTerms);
    }

    const handleCustomerChange = (val) => { setCustomerId(val); setProjectId(""); };

    const patchItem = (uid, patch) => setItems((prev) => prev.map((it) => (it._uid === uid ? { ...it, ...patch } : it)));
    const removeItem = (uid) => setItems((prev) => prev.filter((it) => it._uid !== uid && it._parentUid !== uid));

    const addItem = async (resourceType) => {
        const uid = genUid();
        setItems((prev) => [...prev, { ...blankItem(uid, resourceType, resourceType === "LABOUR" && labourPersonMode), vatPercentage: applyVat ? defaultVatPct : 0 }]);
    };

    // Vehicle lines: pick a model purely for identification/description — no rate
    // lookup, no network call. Per the manual-entry decision (see
    // QUOTE_MODULE_CHANGES.md), the rate is always typed in by the user.
    const handleVehicleModelSelect = (uid, modelId) => {
        const model = vehicleModels.find((m) => String(m.id) === String(modelId));
        if (!model) return;
        patchItem(uid, {
            vehicleModelId: Number(modelId),
            description: model.brandName ? `${model.brandName} ${model.name}` : model.name,
        });
    };

    // MATERIAL/LABOUR/DETOUR still price against an exact inventory record —
    // consumable quantities and detour bundles don't have the "which exact unit"
    // ambiguity a serialized vehicle or a specific person does.
    const handleResourceSelect = async (uid, resourceType, resourceId) => {
        if (!resourceId) return;
        try {
            const params = new URLSearchParams({ type: resourceType, id: resourceId });
            if (projectId) params.set("projectId", projectId);
            const data = await fetchJson(`/api/quotes/resource-rate?${params}`);

            if (resourceType === "DETOUR") {
                if (data.bundleCostEnabled) {
                    patchItem(uid, {
                        detourTemplateId: Number(resourceId), description: data.description,
                        unit: "DAY", quantity: 1, unitPrice: data.dailyRate,
                        _rate: { hourlyRate: data.hourlyRate, dailyRate: data.dailyRate, fullDayHours: data.fullDayHours },
                        _isDetourHeader: false,
                    });
                } else {
                    // Unbundled: this row becomes a zero-priced anchor (never rendered, see
                    // quote-display.js) that the auto-added children point at via parentItemId.
                    patchItem(uid, {
                        detourTemplateId: Number(resourceId), description: data.description,
                        unit: "DAY", quantity: 0, unitPrice: 0, _isDetourHeader: true,
                    });
                    // Person mode: the template's labour is a headcount (labourCount), not priced quantity
                    // rows — those stay in the template but are not turned into quote lines.
                    const children = (data.children || []).filter((c) => !(labourPersonMode && c.resourceType === "LABOUR")).map((c) => ({
                        ...blankItem(genUid(), c.resourceType),
                        _parentUid: uid,
                        materialId: c.resourceType === "MATERIAL" ? c.resourceId : null,
                        labourTypeId: c.resourceType === "LABOUR" ? c.resourceId : null,
                        description: c.description, unit: "DAY", quantity: c.quantity, unitPrice: c.dailyRate,
                        vatPercentage: applyVat ? defaultVatPct : 0,
                    }));
                    setItems((prev) => [...prev, ...children]);
                    if ((data.vehicleCount || data.operatorCount || data.labourCount)) {
                        const labourNote = data.labourCount ? ` and ${data.labourCount} labourer(s)` : "";
                        toast.info(`"${data.description}" also calls for ${data.vehicleCount || 0} vehicle(s), ${data.operatorCount || 0} operator(s)${labourNote} — add them as separate lines if this quote needs to price them.`);
                    }
                }
                return;
            }

            const idField = resourceType === "MATERIAL" ? "materialId" : "labourTypeId";
            const unit = data.unit === "HOUR" ? "HOUR" : "DAY";
            patchItem(uid, {
                [idField]: Number(resourceId), description: data.description, unit,
                unitPrice: unit === "HOUR" ? data.hourlyRate : data.dailyRate,
                _rate: { hourlyRate: data.hourlyRate, dailyRate: data.dailyRate, fullDayHours: data.fullDayHours },
            });
        } catch {
            toast.error("Failed to fetch resource rate");
        }
    };

    const handleUnitChange = (uid, unit) => {
        const item = items.find((it) => it._uid === uid);
        const patch = { unit };
        if (item?._rate) {
            patch.unitPrice = unit === "HOUR" ? item._rate.hourlyRate : item._rate.dailyRate;
        }
        patchItem(uid, patch);
    };

    // Live totals — the exact same pure function the server uses to price the quote.
    const discountType = form.watch("discountType");
    const discountValue = form.watch("discountValue");
    const computeInput = useMemo(() => ({
        items: items.map((it) => ({
            quantity: it.quantity, unitPrice: it.unitPrice,
            withOperator: it.withOperator, operatorRate: it.operatorRate,
            discountType: it.discountType === "NONE" ? null : it.discountType, discountValue: it.discountValue,
            vatPercentage: applyVat ? it.vatPercentage : 0,
        })),
        discountType: discountType === "NONE" ? null : discountType,
        discountValue: Number(discountValue || 0),
        vatEnabled: applyVat && companyVatEnabled,
    }), [items, discountType, discountValue, applyVat, companyVatEnabled]);
    const computed = computeQuoteTotals(computeInput);

    function onSubmit(values) {
        if (!customerId) { toast.error("Validation Error", { description: "Customer is required" }); return; }
        if (items.length === 0) { toast.error("Validation Error", { description: "At least one line item is required" }); return; }
        setShowConfirmDialog(true);
    }

    const { mutate: saveQuote, isPending: isSaving } = useMutation({
        mutationFn: async (values) => {
            const payload = {
                customerId: Number(customerId),
                projectId: projectId ? Number(projectId) : null,
                date: values.date, validUntil: values.validUntil,
                reference: values.reference || null, subject: values.subject || null,
                notes: values.notes || null, terms: values.terms || null,
                discountType: values.discountType === "NONE" ? null : values.discountType,
                discountValue: Number(values.discountValue || 0),
                vatEnabled: applyVat,
                items: items.map((it) => ({
                    tempId: it._uid, parentTempId: it._parentUid,
                    resourceType: it.resourceType,
                    vehicleId: it.vehicleId, vehicleModelId: it.vehicleModelId, operatorId: it.operatorId, materialId: it.materialId,
                    labourTypeId: it.labourTypeId, detourTemplateId: it.detourTemplateId,
                    description: it.description, narration: it.narration || null, unit: it.unit,
                    quantity: Number(it.quantity || 0), unitPrice: Number(it.unitPrice || 0),
                    withOperator: it.withOperator, operatorRate: Number(it.operatorRate || 0),
                    discountType: it.discountType === "NONE" ? null : it.discountType, discountValue: Number(it.discountValue || 0),
                    vatPercentage: applyVat ? Number(it.vatPercentage || 0) : 0,
                })),
            };

            // Revise: nothing is written to the database until this fetch fires — the
            // new revision row and the source's Superseded flip both happen atomically
            // inside /revise, only on explicit confirm. Navigating to this page, or
            // cancelling out of it, creates nothing.
            const url = mode === "edit" ? `/api/quotes/${initialData.id}` : mode === "revise" ? `/api/quotes/${initialData.id}/revise` : "/api/quotes";
            const method = mode === "edit" ? "PUT" : "POST";
            const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
            if (!response.ok) {
                const error = await response.json();
                throw new Error(error.error || `Failed to ${mode === "edit" ? "update" : mode === "revise" ? "create revision of" : "create"} quote`);
            }
            return response.json();
        },
        onSuccess: async (data) => {
            toast.success(mode === "edit" ? "Quote updated successfully" : mode === "revise" ? "New quote revision created successfully" : "Quote created successfully");
            await queryClient.invalidateQueries({ queryKey: ["quotes-list"], refetchType: "all" });
            router.refresh();
            router.push(`/quotes/${mode === "edit" ? initialData.id : data.quoteId}`);
        },
        onError: (error) => { console.error(error); toast.error(error.message); },
        onSettled: () => setShowConfirmDialog(false),
    });

    const dialogTitle = mode === "edit" ? "Save Quote Changes?" : mode === "revise" ? "Create Revision?" : "Create Quote?";
    const dialogDescription = mode === "edit"
        ? "This will update the quote's details and line items."
        : mode === "revise"
        ? "This will create a new revision of this quote as a draft (numbered sequentially) and mark the current revision as Superseded."
        : "This will create a new draft quote, numbered sequentially.";

    return (
        <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8 pb-24">
                <div className="space-y-8">
                    <FormCard title="Quote Details" description="Select a customer and (optionally) a project." icon={FileText}>
                        <div className="space-y-4">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <FormLabel>Customer <span className="text-red-500">*</span></FormLabel>
                                    <Select value={customerId} onValueChange={handleCustomerChange}>
                                        <FormControl><SelectTrigger><SelectValue placeholder="Select Customer" /></SelectTrigger></FormControl>
                                        <SelectContent>
                                            {customers.map((c) => (<SelectItem key={c.id} value={c.id.toString()}>{c.companyName}</SelectItem>))}
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div className="space-y-2">
                                    <FormLabel>Project</FormLabel>
                                    <Select value={projectId} onValueChange={setProjectId} disabled={!customerId}>
                                        <FormControl><SelectTrigger><SelectValue placeholder={!customerId ? "Select Customer First" : "General (no project)"} /></SelectTrigger></FormControl>
                                        <SelectContent>
                                            {projects.map((p) => (<SelectItem key={p.id} value={p.id.toString()}>{p.name}</SelectItem>))}
                                        </SelectContent>
                                    </Select>
                                    <FormDescription>Optional — leave unset for a general quote.</FormDescription>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <FormField control={form.control} name="date" render={({ field }) => (
                                    <FormItem className="flex flex-col">
                                        <FormLabel>Quote Date <span className="text-red-500">*</span></FormLabel>
                                        <FormControl><FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="Select quote date" /></FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )} />
                                <FormField control={form.control} name="validUntil" render={({ field }) => (
                                    <FormItem className="flex flex-col">
                                        <FormLabel>Valid Until</FormLabel>
                                        <FormControl><FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="Select validity date" /></FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )} />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <FormField control={form.control} name="reference" render={({ field }) => (
                                    <FormItem><FormLabel>Reference</FormLabel><FormControl><Input {...field} placeholder="e.g. RFQ-2026-014" /></FormControl><FormMessage /></FormItem>
                                )} />
                                <FormField control={form.control} name="subject" render={({ field }) => (
                                    <FormItem><FormLabel>Subject</FormLabel><FormControl><Input {...field} placeholder="e.g. Site excavation works" /></FormControl><FormMessage /></FormItem>
                                )} />
                            </div>

                            <FormField control={form.control} name="notes" render={({ field }) => (
                                <FormItem><FormLabel>Notes</FormLabel><FormControl><Textarea placeholder="Internal or customer-facing notes..." className="resize-none font-sans" {...field} /></FormControl><FormMessage /></FormItem>
                            )} />
                        </div>
                    </FormCard>

                    <Card className="border border-border bg-card shadow-xs rounded-xl">
                        <CardHeader className="pb-3 border-b">
                            <CardTitle className="text-base flex items-center gap-2"><FileText className="h-4 w-4" /> Line Items</CardTitle>
                            <CardDescription>Add resources and set their rate, unit, discount, VAT and narration.</CardDescription>
                        </CardHeader>
                        <CardContent className="pt-6 space-y-4">
                            {items.length === 0 ? (
                                <div className="h-40 flex flex-col items-center justify-center text-muted-foreground bg-muted/10 rounded-md border-2 border-dashed">
                                    <FileText className="h-8 w-8 mb-2 opacity-20" />
                                    <p className="text-sm">No line items yet. Add a resource below.</p>
                                </div>
                            ) : (
                                <div className="space-y-3">
                                    {items.filter((it) => !it._isDetourHeader).map((item) => {
                                        const computedLine = computed.items[items.findIndex((i) => i._uid === item._uid)];
                                        return (
                                            <QuoteItemRow key={item._uid} item={item} lineTotal={computedLine?.lineTotal ?? 0}
                                                vehicleModels={vehicleModels} materials={materials} labours={labours} labourPersonMode={labourPersonMode} detourTemplates={detourTemplates}
                                                currencySymbol={currencySymbol}
                                                onPatch={(patch) => patchItem(item._uid, patch)}
                                                onVehicleModelSelect={(modelId) => handleVehicleModelSelect(item._uid, modelId)}
                                                onResourceSelect={(resourceId) => handleResourceSelect(item._uid, item.resourceType, resourceId)}
                                                onUnitChange={(unit) => handleUnitChange(item._uid, unit)}
                                                onRemove={() => removeItem(item._uid)}
                                            />
                                        );
                                    })}
                                </div>
                            )}

                            <div className="flex flex-wrap gap-2">
                                {RESOURCE_TYPES.map(({ type, label, icon: Icon }) => (
                                    <Button key={type} type="button" variant="outline" size="sm" onClick={() => addItem(type)} className="gap-1.5">
                                        <Icon className="h-3.5 w-3.5" /> <Plus className="h-3 w-3" /> {label}
                                    </Button>
                                ))}
                            </div>
                        </CardContent>
                    </Card>

                    <FormCard title="Discount & VAT" description="Apply an optional discount across the whole quote and control whether VAT applies." icon={FileText}>
                        <div className="space-y-4">
                            <div className="flex items-center gap-2">
                                <Checkbox id="applyVat" checked={applyVat} onCheckedChange={setApplyVat} disabled={!companyVatEnabled} />
                                <Label htmlFor="applyVat" className="text-sm font-normal cursor-pointer select-none">
                                    Apply VAT {!companyVatEnabled && <span className="text-muted-foreground">(VAT is disabled in Company Settings)</span>}
                                </Label>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <FormField control={form.control} name="discountType" render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Quote-Level Discount</FormLabel>
                                        <Select value={field.value} onValueChange={field.onChange}>
                                            <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                                            <SelectContent>
                                                <SelectItem value="NONE">No Discount</SelectItem>
                                                <SelectItem value="PERCENT">Percent (%)</SelectItem>
                                                <SelectItem value="AMOUNT">Fixed Amount</SelectItem>
                                            </SelectContent>
                                        </Select>
                                        <FormMessage />
                                    </FormItem>
                                )} />
                                <FormField control={form.control} name="discountValue" render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Discount Value</FormLabel>
                                        <FormControl><Input type="number" step="0.01" min={0} {...field} disabled={form.watch("discountType") === "NONE"} /></FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )} />
                            </div>
                        </div>
                    </FormCard>

                    <FormCard title="Terms & Conditions" description="Define the terms and conditions for this quote." icon={FileText}>
                        <FormField control={form.control} name="terms" render={({ field }) => (
                            <FormItem><FormControl><Textarea placeholder="Payment terms, validity, delivery conditions, etc..." className="resize-none font-sans" rows={3} {...field} value={field.value || ""} /></FormControl><FormMessage /></FormItem>
                        )} />
                    </FormCard>

                    <Card className="border border-border bg-card shadow-xs rounded-xl">
                        <CardContent className="pt-6">
                            <div className="flex flex-col items-end gap-2">
                                <div className="flex justify-between w-64 text-sm">
                                    <span className="text-muted-foreground">Subtotal:</span>
                                    <span className="font-medium flex items-center gap-1"><CurrencySymbol symbol={currencySymbol} />{round2(computed.subtotal + computed.discountAmount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                </div>
                                {computed.discountAmount > 0 && (
                                    <div className="flex justify-between w-64 text-sm">
                                        <span className="text-muted-foreground">Discount:</span>
                                        <span className="font-medium text-amber-600 flex items-center gap-1">-<CurrencySymbol symbol={currencySymbol} />{computed.discountAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>
                                )}
                                {applyVat && companyVatEnabled && (
                                    <div className="flex justify-between w-64 text-sm">
                                        <span className="text-muted-foreground">VAT:</span>
                                        <span className="font-medium flex items-center gap-1"><CurrencySymbol symbol={currencySymbol} />{computed.vatTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>
                                )}
                                <div className="flex justify-between w-64 text-base font-bold border-t pt-2 mt-1">
                                    <span>Total:</span>
                                    <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400"><CurrencySymbol symbol={currencySymbol} />{computed.grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                </div>
                            </div>
                        </CardContent>
                    </Card>
                </div>

                <StickyFooter isSaving={isSaving} cancelLink={isEditLike ? `/quotes/${initialData.id}` : "/quotes"} saveLabel={mode === "edit" ? "Save Changes" : mode === "revise" ? "Create Revision" : "Create Quote"} />
            </form>

            <AlertDialog open={showConfirmDialog} onOpenChange={setShowConfirmDialog}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{dialogTitle}</AlertDialogTitle>
                        <AlertDialogDescription>{dialogDescription}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={(e) => { e.preventDefault(); form.handleSubmit((values) => saveQuote(values))(); }} className="bg-emerald-600 hover:bg-emerald-700">
                            Continue
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </Form>
    );
}

function resourceOptions(resourceType, { materials, labours, detourTemplates }) {
    if (resourceType === "MATERIAL") return materials.filter((m) => m.status === "ACTIVE").map((m) => ({ id: m.id, label: `${m.name} (${m.materialCode})` }));
    if (resourceType === "LABOUR") return labours.filter((l) => l.status === "ACTIVE" && l.labourMode !== "PERSON").map((l) => ({ id: l.id, label: `${l.labourType} (${l.labourCode})` }));
    if (resourceType === "DETOUR") return detourTemplates.filter((d) => d.status === "ACTIVE").map((d) => ({ id: d.id, label: `${d.name} (${d.templateCode})` }));
    return [];
}

function selectedResourceId(item) {
    if (item.resourceType === "MATERIAL") return item.materialId;
    if (item.resourceType === "LABOUR") return item.labourTypeId;
    if (item.resourceType === "DETOUR") return item.detourTemplateId;
    return null;
}

function QuoteItemRow({ item, lineTotal, vehicleModels, materials, labours, labourPersonMode, detourTemplates, currencySymbol, onPatch, onVehicleModelSelect, onResourceSelect, onUnitChange, onRemove }) {
    const meta = RESOURCE_TYPES.find((r) => r.type === item.resourceType) || RESOURCE_TYPES[0];
    const Icon = meta.icon;
    const isChild = !!item._parentUid;
    const isVehicle = item.resourceType === "VEHICLE";
    // Person-mode labour (new lines) is a generic hourly description line, exactly like an operator.
    // An older quantity-mode line that already points at a labour type keeps its resource picker.
    const isGenericLabour = item.resourceType === "LABOUR" && !!labourPersonMode && !item.labourTypeId;
    const isOperator = item.resourceType === "OPERATOR" || isGenericLabour;
    const options = isVehicle || isOperator ? [] : resourceOptions(item.resourceType, { materials, labours, detourTemplates });

    return (
        <div className={`rounded-xl border p-4 space-y-3 ${isChild ? "ml-6 border-dashed bg-muted/10" : "border-border"}`}>
            <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-medium">
                    <Icon className="h-4 w-4 text-muted-foreground" />
                    {meta.label}{isChild && <span className="text-xs text-muted-foreground font-normal">(from detour template)</span>}
                </div>
                <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/15" onClick={onRemove}>
                    <Trash2 className="h-3.5 w-3.5" />
                </Button>
            </div>

            {isOperator ? (
                <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Description</Label>
                    <Input className="h-9" value={item.description} onChange={(e) => onPatch({ description: e.target.value })} placeholder={isGenericLabour ? "e.g. Labour, Helper, Mason..." : "e.g. Operator, Crane Operator, Standby Operator..."} />
                </div>
            ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                        <Label className="text-xs text-muted-foreground">{isVehicle ? "Vehicle Model" : "Resource"}</Label>
                        {isVehicle ? (
                            <Select value={item.vehicleModelId ? String(item.vehicleModelId) : ""} onValueChange={onVehicleModelSelect}>
                                <SelectTrigger className="h-9"><SelectValue placeholder="Select Vehicle Model" /></SelectTrigger>
                                <SelectContent>
                                    {vehicleModels.map((m) => (
                                        <SelectItem key={m.id} value={String(m.id)}>{m.brandName ? `${m.brandName} ${m.name}` : m.name}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        ) : (
                            <Select value={selectedResourceId(item) ? String(selectedResourceId(item)) : ""} onValueChange={onResourceSelect}>
                                <SelectTrigger className="h-9"><SelectValue placeholder={`Select ${meta.label}`} /></SelectTrigger>
                                <SelectContent>{options.map((o) => (<SelectItem key={o.id} value={String(o.id)}>{o.label}</SelectItem>))}</SelectContent>
                            </Select>
                        )}
                    </div>
                    <div className="space-y-1.5">
                        <Label className="text-xs text-muted-foreground">Description</Label>
                        <Input className="h-9" value={item.description} onChange={(e) => onPatch({ description: e.target.value })} placeholder="Line description" />
                    </div>
                </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Unit</Label>
                    <Select value={item.unit} onValueChange={onUnitChange}>
                        <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="DAY">Day</SelectItem><SelectItem value="HOUR">Hour</SelectItem></SelectContent>
                    </Select>
                </div>
                <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Qty</Label>
                    <Input className="h-9" type="number" step="0.01" value={item.quantity} onChange={(e) => onPatch({ quantity: parseFloat(e.target.value) || 0 })} />
                </div>
                <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Rate</Label>
                    <div className="flex items-center gap-1">
                        <span className="text-xs text-muted-foreground shrink-0">{currencySymbol}</span>
                        <Input className="h-9" type="number" step="0.01" value={item.unitPrice} onChange={(e) => onPatch({ unitPrice: parseFloat(e.target.value) || 0, _rate: null })} />
                    </div>
                </div>
                <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">VAT %</Label>
                    <Input className="h-9" type="number" step="0.1" min={0} value={item.vatPercentage} onChange={(e) => onPatch({ vatPercentage: parseFloat(e.target.value) || 0 })} />
                </div>
                <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Line Total</Label>
                    <div className="h-9 flex items-center font-semibold text-sm">
                        <span className="inline-flex items-center gap-1"><CurrencySymbol symbol={currencySymbol} />{Number(lineTotal || 0).toFixed(2)}</span>
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Line Discount</Label>
                    <div className="flex gap-2">
                        <Select value={item.discountType} onValueChange={(v) => onPatch({ discountType: v })}>
                            <SelectTrigger className="h-9 w-32"><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="NONE">None</SelectItem>
                                <SelectItem value="PERCENT">%</SelectItem>
                                <SelectItem value="AMOUNT">{currencySymbol}</SelectItem>
                            </SelectContent>
                        </Select>
                        <Input className="h-9" type="number" step="0.01" min={0} value={item.discountValue} disabled={item.discountType === "NONE"} onChange={(e) => onPatch({ discountValue: parseFloat(e.target.value) || 0 })} />
                    </div>
                </div>
                <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Narration <span className="font-normal">(shown in PDF, when set)</span></Label>
                    <Input className="h-9" value={item.narration} onChange={(e) => onPatch({ narration: e.target.value })} placeholder="Optional description shown under this line" />
                </div>
            </div>

            {isVehicle && (
                <div className="space-y-2 pt-1">
                    <div className="flex items-center gap-2">
                        <Checkbox id={`with-op-${item._uid}`} checked={item.withOperator} onCheckedChange={(checked) => onPatch({ withOperator: checked })} />
                        <Label htmlFor={`with-op-${item._uid}`} className="text-sm font-normal cursor-pointer select-none">With Operator</Label>
                    </div>
                    {item.withOperator && (
                        <div className="pl-6 max-w-xs space-y-1.5">
                            <Label className="text-xs text-muted-foreground">Operator Rate ({item.unit === "HOUR" ? "per hour" : "per day"})</Label>
                            <div className="flex items-center gap-1">
                                <span className="text-xs text-muted-foreground shrink-0">{currencySymbol}</span>
                                <Input className="h-9" type="number" step="0.01" value={item.operatorRate} onChange={(e) => onPatch({ operatorRate: parseFloat(e.target.value) || 0 })} />
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
