"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import * as z from "zod";
import { Building2, Landmark, Percent, FileText, Phone } from "lucide-react";
import { toast } from "sonner";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/app/Components/ui/form";
import { Input } from "@/app/Components/ui/input";
import { Textarea } from "@/app/Components/ui/textarea";
import { Switch } from "@/app/Components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { FormCard } from "@/app/Components/ui/form-card";
import { StickyFooter } from "@/app/Components/ui/sticky-footer";
import { api, TermsFields } from "./shared";

const supplierSchema = z.object({
    name: z.string().trim().min(1, "Name is required").max(191),
    company: z.string().max(191).optional(),
    trn: z.string().max(64).optional(),
    contact: z.string().max(191).optional(),
    email: z.string().email("Enter a valid email").max(191).or(z.literal("")).optional(),
    address: z.string().max(1000).optional(),
    bankName: z.string().max(191).optional(),
    bankAccount: z.string().max(191).optional(),
    iban: z.string().max(64).optional(),
    paymentTermsDays: z.coerce.number().int().min(0).max(365),
    isVehicleOwner: z.boolean(),
    status: z.enum(["ACTIVE", "INACTIVE"]),
    notes: z.string().max(2000).optional(),
    payoutMethod: z.string().optional(),
    payoutRateType: z.string().optional(),
    payoutRate: z.union([z.string(), z.number()]).optional(),
    payoutPercentage: z.union([z.string(), z.number()]).optional(),
    payoutMonthlyAmount: z.union([z.string(), z.number()]).optional(),
});

const str = (v) => (v === null || v === undefined ? "" : String(v));

// Add / edit an owner or supplier as a full page (same pattern as the vehicle and operator forms).
export function SupplierForm({ initialData }) {
    const router = useRouter();
    const queryClient = useQueryClient();
    const [saving, setSaving] = useState(false);
    const form = useForm({
        resolver: zodResolver(supplierSchema),
        defaultValues: {
            name: str(initialData?.name), company: str(initialData?.company), trn: str(initialData?.trn),
            contact: str(initialData?.contact), email: str(initialData?.email), address: str(initialData?.address),
            bankName: str(initialData?.bankName), bankAccount: str(initialData?.bankAccount), iban: str(initialData?.iban),
            paymentTermsDays: initialData?.paymentTermsDays ?? 30,
            isVehicleOwner: initialData ? !!initialData.isVehicleOwner : true,
            status: initialData?.status || "ACTIVE",
            notes: str(initialData?.notes),
            payoutMethod: str(initialData?.payoutMethod), payoutRateType: str(initialData?.payoutRateType),
            payoutRate: str(initialData?.payoutRate), payoutPercentage: str(initialData?.payoutPercentage),
            payoutMonthlyAmount: str(initialData?.payoutMonthlyAmount),
        },
    });
    const terms = {
        payoutMethod: form.watch("payoutMethod"), payoutRateType: form.watch("payoutRateType"), payoutRate: form.watch("payoutRate"),
        payoutPercentage: form.watch("payoutPercentage"), payoutMonthlyAmount: form.watch("payoutMonthlyAmount"),
    };

    const onSubmit = async (data) => {
        setSaving(true);
        try {
            await api(initialData ? `/api/suppliers/${initialData.id}` : "/api/suppliers", { method: initialData ? "PUT" : "POST", body: data });
            toast.success(initialData ? "Owner updated" : "Owner created");
            await queryClient.invalidateQueries({ queryKey: ["suppliers"] });
            await queryClient.invalidateQueries({ queryKey: ["supplier"] });
            router.refresh();
            router.push(initialData ? `/suppliers/${initialData.id}` : "/suppliers");
        } catch (error) {
            toast.error(error.message);
        } finally {
            setSaving(false);
        }
    };

    const text = (name, label, props = {}) => (
        <FormField control={form.control} name={name} render={({ field }) => (
            <FormItem><FormLabel>{label}</FormLabel><FormControl><Input {...field} value={field.value ?? ""} {...props} /></FormControl><FormMessage /></FormItem>
        )} />
    );

    return (
        <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8 pb-8">
                <div className="grid gap-6 md:grid-cols-2">
                    <FormCard title="Basic Details" description="Who this is" icon={Building2}>
                        <div className="grid gap-6">
                            {text("name", <>Name <span className="text-red-500">*</span></>)}
                            {text("company", "Company")}
                            {text("trn", "TRN")}
                            <FormField control={form.control} name="isVehicleOwner" render={({ field }) => (
                                <FormItem className="flex items-center justify-between rounded-lg border p-3">
                                    <div>
                                        <FormLabel>Vehicle owner</FormLabel>
                                        <FormDescription>On for owners of third-party vehicles (payout statements). Off for other suppliers such as workshops.</FormDescription>
                                    </div>
                                    <FormControl><Switch checked={!!field.value} onCheckedChange={field.onChange} /></FormControl>
                                </FormItem>
                            )} />
                            <FormField control={form.control} name="status" render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Status</FormLabel>
                                    <Select onValueChange={field.onChange} value={field.value}>
                                        <FormControl><SelectTrigger className="w-full"><SelectValue /></SelectTrigger></FormControl>
                                        <SelectContent>
                                            <SelectItem value="ACTIVE">Active</SelectItem>
                                            <SelectItem value="INACTIVE">Inactive</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <FormMessage />
                                </FormItem>
                            )} />
                        </div>
                    </FormCard>

                    <FormCard title="Contact" description="How to reach them" icon={Phone}>
                        <div className="grid gap-6">
                            {text("contact", "Contact")}
                            {text("email", "Email", { type: "email" })}
                            <FormField control={form.control} name="address" render={({ field }) => (
                                <FormItem><FormLabel>Address</FormLabel><FormControl><Textarea rows={3} {...field} value={field.value ?? ""} /></FormControl><FormMessage /></FormItem>
                            )} />
                        </div>
                    </FormCard>
                </div>

                <FormCard title="Bank & Payment" description="Where payouts and payments go" icon={Landmark}>
                    <div className="grid gap-6 md:grid-cols-2">
                        {text("bankName", "Bank")}
                        {text("bankAccount", "Account no.")}
                        {text("iban", "IBAN")}
                        {text("paymentTermsDays", "Payment terms (days)", { type: "number", min: 0 })}
                    </div>
                </FormCard>

                <FormCard title="Payout Terms" description="How this owner is paid. Leave on the company default unless this owner is paid differently." icon={Percent}>
                    <p className="text-xs text-muted-foreground mb-4">The company default is set in Settings &gt; Third-Party Payouts. A single vehicle can override these terms again on its own form.</p>
                    <TermsFields value={terms} inheritLabel="Use company default" onChange={(t) => Object.entries(t).forEach(([k, v]) => form.setValue(k, v, { shouldDirty: true }))} />
                </FormCard>

                <FormCard title="Notes" description="Anything else worth remembering" icon={FileText}>
                    <FormField control={form.control} name="notes" render={({ field }) => (
                        <FormItem><FormControl><Textarea rows={3} {...field} value={field.value ?? ""} /></FormControl><FormMessage /></FormItem>
                    )} />
                </FormCard>

                <StickyFooter isSaving={saving} onCancel={() => router.back()} saveLabel={initialData ? "Update Owner" : "Create Owner"} />
            </form>
        </Form>
    );
}
