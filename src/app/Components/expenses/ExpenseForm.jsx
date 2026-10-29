"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import * as z from "zod";
import { Banknote, FileText, Link as LinkIcon, Upload, Paperclip, X, Lock } from "lucide-react";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage, } from "@/app/Components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, } from "@/app/Components/ui/select";
import { Input } from "@/app/Components/ui/input";
import { Button } from "@/app/Components/ui/button";
import { Textarea } from "@/app/Components/ui/textarea";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";
import { toast } from "sonner";
import { FormCard } from "@/app/Components/ui/form-card";
import { StickyFooter } from "@/app/Components/ui/sticky-footer";
import { MasterConfigNotice } from "@/app/Components/common/MasterConfigNotice";
import { VatSupplierFields } from "@/app/Components/expenses/VatSupplierFields";
import { useSettings } from "@/app/Components/providers/SettingsProvider";

const expenseSchema = z.object({
    expenseTypeId: z.string().min(1, "Expense type is required"),
    date: z.date({
        required_error: "Date is required",
    }),
    amount: z.string().min(1, "Amount is required"),
    status: z.enum(["DRAFT", "CONFIRMED"]).optional(),

    // Associations
    vehicleId: z.string().optional(),
    operatorId: z.string().optional(),
    labourId: z.string().optional(),
    projectId: z.string().optional(),
    assignmentId: z.string().optional(),

    // Additional Details
    description: z.string().optional(),

    // Supplier & VAT (amount above is always the net, ex-VAT figure)
    supplierId: z.string().optional(),
    supplierName: z.string().optional(),
    supplierTrn: z.string().optional(),
    vatApplicable: z.boolean().optional(),
    vatPercentage: z.string().optional(),
    vatAmount: z.string().optional(),
});

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

export function ExpenseForm({ initialData, isEdit = false }) {
    const router = useRouter();
    const queryClient = useQueryClient();
    const fileInputRef = useRef(null);
    const [pendingFile, setPendingFile] = useState(null);
    const [currentAttachmentUrl, setCurrentAttachmentUrl] = useState(initialData?.attachmentUrl || null);
    // A confirmed expense is settled: the API rejects edits until it is reverted to Draft.
    const [locked, setLocked] = useState(isEdit && initialData?.status === "CONFIRMED");
    const [reverting, setReverting] = useState(false);

    // Form instance
    const form = useForm({
        resolver: zodResolver(expenseSchema),
        defaultValues: {
            expenseTypeId: initialData?.expenseTypeId?.toString() || "",
            date: initialData?.date ? new Date(initialData.date) : new Date(),
            amount: initialData?.amount?.toString() || "",
            status: initialData?.status || "DRAFT",
            vehicleId: initialData?.vehicleId?.toString() || "",
            operatorId: initialData?.operatorId?.toString() || "",
            labourId: initialData?.labourId?.toString() || "",
            projectId: initialData?.projectId?.toString() || "",
            assignmentId: initialData?.assignmentId?.toString() || "",
            description: initialData?.description || "",
            supplierId: initialData?.supplierId?.toString() || "",
            supplierName: initialData?.supplierName || "",
            supplierTrn: initialData?.supplierTrn || "",
            vatApplicable: !!initialData?.vatApplicable,
            vatPercentage: initialData?.vatApplicable ? String(initialData.vatPercentage ?? "") : "",
            vatAmount: initialData?.vatApplicable ? String(initialData.vatAmount ?? "") : "",
        },
    });
    const { settings } = useSettings();
    const vatEnabled = !!settings?.enableVat;

    const selectedProjectId = form.watch("projectId");

    // Queries
    const { data: expenseTypes = [], isLoading: expenseTypesLoading } = useQuery({
        queryKey: ["config", "expense-types"],
        queryFn: () => fetch('/api/settings/master/expense').then(res => res.json()),
        staleTime: 5 * 60 * 1000,
    });

    // Category > sub-category. The expense stores the leaf (the sub-category when one is chosen, else the category).
    const leafId = form.watch("expenseTypeId");
    const leaf = expenseTypes.find((t) => String(t.id) === leafId);
    const [categoryId, setCategoryId] = useState(() => {
        const t = expenseTypes.find((x) => String(x.id) === (initialData?.expenseTypeId?.toString() || ""));
        return t?.parentId ? String(t.parentId) : initialData?.expenseTypeId?.toString() || "";
    });
    useEffect(() => {
        // types load after first render: derive the category for an existing expense once they arrive
        if (!categoryId && leaf) setCategoryId(leaf.parentId ? String(leaf.parentId) : String(leaf.id));
    }, [leaf, categoryId]);
    const topLevel = expenseTypes.filter((t) => !t.parentId);
    const subOptions = expenseTypes.filter((t) => String(t.parentId) === categoryId && t.isActive);
    const leafIsSub = !!leaf?.parentId;
    const category = expenseTypes.find((t) => String(t.id) === categoryId);
    const vatDefault = !!(leaf?.vatDefault || category?.vatDefault);

    const { data: vehiclesData } = useQuery({
        queryKey: ["vehicles"],
        queryFn: () => fetch('/api/vehicles').then(res => res.json()),
        staleTime: 30 * 1000,
    });
    const vehicles = vehiclesData?.vehicles || vehiclesData?.items || (Array.isArray(vehiclesData) ? vehiclesData : []);

    const { data: operatorsData } = useQuery({
        queryKey: ["operators"],
        queryFn: () => fetch('/api/operators').then(res => res.json()),
        staleTime: 30 * 1000,
    });
    const operators = operatorsData?.operators || operatorsData?.items || (Array.isArray(operatorsData) ? operatorsData : []);

    // Person-mode labour behaves like an operator, so an expense can be tagged to a labourer.
    // Show the selector in person mode, or when editing an expense that already has one.
    const { data: labourSettings } = useQuery({
        queryKey: ["labour-settings-public"],
        queryFn: () => fetch('/api/labours/settings').then(res => (res.ok ? res.json() : null)),
        // Always re-check on open so switching labour mode shows/hides the selector immediately.
        staleTime: 0,
        refetchOnMount: "always",
    });
    const showLabour = labourSettings?.labourMode === "PERSON" || !!initialData?.labourId;
    const { data: labourData } = useQuery({
        queryKey: ["labours", "person-list"],
        queryFn: () => fetch('/api/labours?mode=PERSON').then(res => res.json()),
        enabled: showLabour,
        staleTime: 0,
    });
    const labourers = labourData?.labours || labourData?.items || (Array.isArray(labourData) ? labourData : []);

    const { data: projectsData } = useQuery({
        queryKey: ["projects"],
        queryFn: () => fetch('/api/projects').then(res => res.json()),
        staleTime: 30 * 1000,
    });
    const projects = projectsData?.projects || projectsData?.items || (Array.isArray(projectsData) ? projectsData : []);

    const { data: assignmentsData } = useQuery({
        queryKey: ["assignments", "active", selectedProjectId],
        queryFn: async () => {
            const url = selectedProjectId && selectedProjectId !== "NONE" 
                ? `/api/assignments?projectId=${selectedProjectId}&status=ACTIVE` 
                : `/api/assignments?status=ACTIVE`;
            const res = await fetch(url);
            return res.json();
        },
        staleTime: 30 * 1000,
    });
    const assignments = assignmentsData?.assignments || (Array.isArray(assignmentsData) ? assignmentsData : []);

    const { mutate: saveExpense, isPending: loading } = useMutation({
        mutationFn: async (data) => {
            const buildPayload = (attachmentUrl) => ({
                expenseTypeId: parseInt(data.expenseTypeId),
                date: data.date.toISOString(),
                amount: parseFloat(data.amount),
                status: data.status,
                vehicleId: data.vehicleId && data.vehicleId !== "NONE" ? parseInt(data.vehicleId) : null,
                operatorId: data.operatorId && data.operatorId !== "NONE" ? parseInt(data.operatorId) : null,
                labourId: data.labourId && data.labourId !== "NONE" ? parseInt(data.labourId) : null,
                projectId: data.projectId && data.projectId !== "NONE" ? parseInt(data.projectId) : null,
                assignmentId: data.assignmentId && data.assignmentId !== "NONE" ? parseInt(data.assignmentId) : null,
                description: data.description,
                attachmentUrl: attachmentUrl || null,
                supplierId: data.supplierId ? parseInt(data.supplierId) : null,
                supplierName: data.supplierName || null,
                supplierTrn: data.supplierTrn || null,
                vatApplicable: !!data.vatApplicable,
                vatAmount: data.vatApplicable && data.vatAmount !== "" ? parseFloat(data.vatAmount) : undefined,
            });

            // For edit with new file: upload first (ID already known)
            let finalAttachmentUrl = currentAttachmentUrl;
            if (isEdit && pendingFile) {
                const fd = new FormData();
                fd.append("file", pendingFile);
                fd.append("folder", `expense/${initialData.id}/attachments`);
                const upRes = await fetch("/api/upload", { method: "POST", body: fd });
                if (!upRes.ok) {
                    const upErr = await upRes.json().catch(() => null);
                    // Nothing has been saved yet, so the user can simply retry.
                    throw new Error(`Receipt upload failed${upErr?.message ? `: ${upErr.message}` : ""}. The expense was not saved.`);
                }
                finalAttachmentUrl = (await upRes.json()).url;
            }

            const url = isEdit ? `/api/expenses/${initialData.id}` : "/api/expenses";
            const method = isEdit ? "PUT" : "POST";
            const response = await fetch(url, {
                method,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(buildPayload(finalAttachmentUrl)),
            });
            if (!response.ok) {
                const error = await response.json();
                throw new Error(error.message || "Something went wrong");
            }
            const expense = await response.json();

            // For create with new file: upload after getting the ID. The expense already exists at this point,
            // so a failed upload is reported (not swallowed) and the user is sent to its edit page to re-attach.
            let attachmentFailed = false;
            if (!isEdit && pendingFile) {
                try {
                    const fd = new FormData();
                    fd.append("file", pendingFile);
                    fd.append("folder", `expense/${expense.id}/attachments`);
                    const upRes = await fetch("/api/upload", { method: "POST", body: fd });
                    if (!upRes.ok) throw new Error("upload failed");
                    const { url: uploadedUrl } = await upRes.json();
                    const attachRes = await fetch(`/api/expenses/${expense.id}`, {
                        method: "PUT",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(buildPayload(uploadedUrl)),
                    });
                    if (!attachRes.ok) throw new Error("attach failed");
                } catch {
                    attachmentFailed = true;
                }
            }
            return { expense, attachmentFailed };
        },
        onSuccess: async ({ expense, attachmentFailed }) => {
            await queryClient.invalidateQueries({ queryKey: ["expenses"], refetchType: "all" });
            router.refresh();
            if (attachmentFailed) {
                toast.warning("Expense saved, but the receipt could not be uploaded. Please attach it again.", { duration: 10000 });
                router.push(`/expenses/edit/${expense.id}`);
                return;
            }
            toast.success(isEdit ? "Expense updated successfully" : "Expense recorded successfully");
            router.push("/expenses");
        },
        onError: (error) => {
            toast.error(error.message);
        }
    });

    const onSubmit = (data) => {
        if (locked) { toast.error("This expense is confirmed. Revert it to Draft before editing."); return; }
        saveExpense(data);
    };

    const revertToDraft = async () => {
        setReverting(true);
        try {
            const res = await fetch(`/api/expenses/${initialData.id}/status`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: "DRAFT" }),
            });
            if (!res.ok) {
                const err = await res.json().catch(() => null);
                throw new Error(err?.message || "Failed to revert expense");
            }
            form.setValue("status", "DRAFT");
            setLocked(false);
            await queryClient.invalidateQueries({ queryKey: ["expenses"], refetchType: "all" });
            toast.success("Expense reverted to Draft. You can edit it now.");
        } catch (e) {
            toast.error(e.message);
        } finally {
            setReverting(false);
        }
    };

    return (
        <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8 pb-24">
                {!isEdit && !expenseTypesLoading && expenseTypes.length === 0 && (
                    <MasterConfigNotice
                        message="Expense Types have not been configured yet. Please add one in Master Settings before adding an expense."
                        href="/settings?tab=master&sub=expense"
                    />
                )}
                {locked && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200">
                        <span className="flex items-center gap-2"><Lock className="h-4 w-4 shrink-0" /> This expense is confirmed and locked. Revert it to Draft to make changes.</span>
                        <Button type="button" size="sm" variant="outline" onClick={revertToDraft} disabled={reverting}>
                            {reverting ? "Reverting..." : "Revert to Draft"}
                        </Button>
                    </div>
                )}
                <fieldset disabled={locked} className="min-w-0 space-y-8 border-0 p-0 m-0">
                <div className="grid gap-6 md:grid-cols-2">

                    {/* Section 1: Basic Details */}
                    <FormCard title="Basic Details" description="Core expense information" icon={Banknote}>
                        <div className="grid gap-6">
                            <FormField control={form.control} name="expenseTypeId" render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Expense Category <span className="text-red-500">*</span></FormLabel>
                                    <Select
                                        value={categoryId || undefined}
                                        onValueChange={(v) => { setCategoryId(v); field.onChange(v); }}
                                    >
                                        <FormControl>
                                            <SelectTrigger><SelectValue placeholder="Select category" /></SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            {topLevel.filter(t => t.isActive || String(t.id) === categoryId).map((type) => (
                                                <SelectItem key={type.id} value={type.id.toString()}>{type.name}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <FormMessage />
                                </FormItem>
                            )} />

                            {subOptions.length > 0 && (
                                <FormItem>
                                    <FormLabel>Sub-category (Optional)</FormLabel>
                                    <Select
                                        value={leafIsSub ? form.watch("expenseTypeId") : "NONE"}
                                        onValueChange={(v) => form.setValue("expenseTypeId", v === "NONE" ? categoryId : v, { shouldDirty: true, shouldValidate: true })}
                                    >
                                        <SelectTrigger><SelectValue placeholder="Select sub-category" /></SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="NONE">None</SelectItem>
                                            {subOptions.map((t) => <SelectItem key={t.id} value={t.id.toString()}>{t.name}</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                </FormItem>
                            )}

                            <div className="grid grid-cols-2 gap-6">
                                <FormField control={form.control} name="date" render={({ field }) => (
                                    <FormItem className="flex flex-col">
                                        <FormLabel>Date <span className="text-red-500">*</span></FormLabel>
                                        <FormControl>
                                            <FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="Pick a date" />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )} />

                                <FormField control={form.control} name="amount" render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>{vatEnabled ? "Amount (excl. VAT)" : "Amount (AED)"} <span className="text-red-500">*</span></FormLabel>
                                        <FormControl>
                                            <Input type="number" step="0.01" placeholder="0.00" {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )} />
                            </div>

                            <FormField control={form.control} name="status" render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Status</FormLabel>
                                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                                        <FormControl>
                                            <SelectTrigger><SelectValue /></SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            <SelectItem value="DRAFT">Draft</SelectItem>
                                            <SelectItem value="CONFIRMED">Confirmed</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <FormMessage />
                                </FormItem>
                            )} />
                        </div>
                    </FormCard>

                    {/* Section 2: Associations */}
                    <FormCard title="Associations" description="Link this expense to specific entities" icon={LinkIcon}>
                        <div className="grid gap-6">
                            <FormField control={form.control} name="vehicleId" render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Vehicle (Optional)</FormLabel>
                                    <Select onValueChange={field.onChange} value={field.value || undefined}>
                                        <FormControl>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Select vehicle" />
                                            </SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            <SelectItem value="NONE">None</SelectItem>
                                            {vehicles.map((v) => (
                                                <SelectItem key={v.id} value={v.id.toString()}>{v.vehicleCode}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <FormMessage />
                                </FormItem>
                            )} />

                            <FormField control={form.control} name="operatorId" render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Operator (Optional)</FormLabel>
                                    <Select onValueChange={field.onChange} value={field.value || undefined}>
                                        <FormControl>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Select operator" />
                                            </SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            <SelectItem value="NONE">None</SelectItem>
                                            {operators.map((o) => (
                                                <SelectItem key={o.id} value={o.id.toString()}>{o.name}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <FormMessage />
                                </FormItem>
                            )} />

                            {showLabour && (
                                <FormField control={form.control} name="labourId" render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Labourer (Optional)</FormLabel>
                                        <Select onValueChange={field.onChange} value={field.value || undefined}>
                                            <FormControl>
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Select labourer" />
                                                </SelectTrigger>
                                            </FormControl>
                                            <SelectContent>
                                                <SelectItem value="NONE">None</SelectItem>
                                                {labourers.map((l) => (
                                                    <SelectItem key={l.id} value={l.id.toString()}>{l.labourCode ? `${l.labourCode} - ${l.labourType}` : l.labourType}</SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        <FormMessage />
                                    </FormItem>
                                )} />
                            )}

                            <FormField control={form.control} name="projectId" render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Project (Optional)</FormLabel>
                                    <Select onValueChange={field.onChange} value={field.value || undefined}>
                                        <FormControl>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Select project" />
                                            </SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            <SelectItem value="NONE">None</SelectItem>
                                            {projects.map((p) => (
                                                <SelectItem key={p.id} value={p.id.toString()}>{p.name}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <FormMessage />
                                </FormItem>
                            )} />

                            <FormField control={form.control} name="assignmentId" render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Assignment (Optional)</FormLabel>
                                    <Select onValueChange={field.onChange} value={field.value || undefined}>
                                        <FormControl>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Select assignment" />
                                            </SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            <SelectItem value="NONE">None</SelectItem>
                                            {assignments.map((a) => (
                                                <SelectItem key={a.id} value={a.id.toString()}>{a.assignmentCode}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <FormDescription>Filter by project above to narrow down.</FormDescription>
                                    <FormMessage />
                                </FormItem>
                            )} />
                        </div>
                    </FormCard>
                </div>

                {/* Section 3: Additional Details */}
                <VatSupplierFields form={form} vatDefault={vatDefault} isEdit={isEdit} />

                <FormCard title="Additional Information" description="Provide descriptions or attachments" icon={FileText}>
                    <div className="grid gap-6 md:grid-cols-2">
                        <FormField control={form.control} name="description" render={({ field }) => (
                            <FormItem>
                                <FormLabel>Description / Remarks</FormLabel>
                                <FormControl>
                                    <Textarea placeholder="Enter details..." className="resize-none h-32" {...field} />
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )} />

                        <FormItem>
                            <FormLabel>Receipt / Attachment (Optional)</FormLabel>
                            <div className="flex flex-col gap-2">
                                {currentAttachmentUrl && !pendingFile && (
                                    <div className="flex items-center gap-2 text-sm border rounded-md p-2 bg-muted/40">
                                        <Paperclip className="h-4 w-4 text-muted-foreground shrink-0" />
                                        <span className="truncate flex-1 text-muted-foreground">
                                            {currentAttachmentUrl.split("/").pop()}
                                        </span>
                                        <Button type="button" variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={() => setCurrentAttachmentUrl(null)}>
                                            <X className="h-3 w-3" />
                                        </Button>
                                    </div>
                                )}
                                {pendingFile && (
                                    <div className="flex items-center gap-2 text-sm border border-blue-200 rounded-md p-2 bg-blue-50 dark:bg-blue-950/30 dark:border-blue-800">
                                        <Paperclip className="h-4 w-4 text-blue-500 shrink-0" />
                                        <span className="truncate flex-1 text-blue-700 dark:text-blue-300">{pendingFile.name}</span>
                                        <Button type="button" variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={() => setPendingFile(null)}>
                                            <X className="h-3 w-3" />
                                        </Button>
                                    </div>
                                )}
                                {!currentAttachmentUrl && !pendingFile && (
                                    <Button type="button" variant="outline" className="w-full" onClick={() => fileInputRef.current?.click()}>
                                        <Upload className="mr-2 h-4 w-4" /> Upload Receipt
                                    </Button>
                                )}
                                {(currentAttachmentUrl || pendingFile) && (
                                    <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => fileInputRef.current?.click()}>
                                        <Upload className="mr-2 h-3 w-3" /> Replace File
                                    </Button>
                                )}
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    className="hidden"
                                    accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"
                                    onChange={(e) => { setPendingFile(e.target.files?.[0] || null); e.target.value = ""; }}
                                />
                            </div>
                            <FormDescription>PDF, image, or document up to 10 MB.</FormDescription>
                        </FormItem>
                    </div>
                </FormCard>
                </fieldset>

                <StickyFooter
                    isSaving={loading}
                    onCancel={() => router.back()}
                    saveLabel={isEdit ? "Update Expense" : "Record Expense"}
                />
            </form>
        </Form>
    );
}
