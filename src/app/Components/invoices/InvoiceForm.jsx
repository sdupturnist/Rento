"use client";
import { useRef, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { format, addDays } from "date-fns";
import { FileText, Upload, Paperclip, X, FileCheck, ExternalLink, Loader2, ChevronDown } from "lucide-react";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from "@/app/Components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { Input } from "@/app/Components/ui/input";
import { Button } from "@/app/Components/ui/button";
import { Textarea } from "@/app/Components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/app/Components/ui/card";
import { Checkbox } from "@/app/Components/ui/checkbox";
import { Popover, PopoverTrigger, PopoverContent } from "@/app/Components/ui/popover";
import { Label } from "@/app/Components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { toast } from "sonner";
import { Separator } from "@/app/Components/ui/separator";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";
import { FormCard } from "@/app/Components/ui/form-card";
import { StickyFooter } from "@/app/Components/ui/sticky-footer";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/app/Components/ui/alert-dialog";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { useSettings } from "@/app/Components/providers/SettingsProvider";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { CustomerLink } from "@/app/Components/customers/CustomerLink";
import { ProjectLink } from "@/app/Components/projects/ProjectLink";
import { TimesheetLink } from "@/app/Components/timesheets/TimesheetLink";
import { computeInvoiceItemTotal } from "@/app/lib/invoice-totals";

const invoiceSchema = z.object({
    timesheetIds: z.array(z.string()).min(1, "Select at least one timesheet"),
    date: z.date({ message: "Invoice date is required" }),
    dueDate: z.date().optional().nullable(),
    notes: z.string().optional(),
    lpoNumber: z.string().optional().nullable().or(z.literal("")),
    adjustmentAmount: z.coerce.number().optional().default(0),
    adjustmentNote: z.string().optional().nullable().or(z.literal("")),
    terms: z.string().optional().nullable().or(z.literal("")),
});

export function InvoiceForm({ mode = "create", initialData = null, defaultTimesheetId = null }) {
    const router = useRouter();
    const queryClient = useQueryClient();
    const lpoFileInputRef = useRef(null);
    const attachmentFileInputRef = useRef(null);
    const [showConfirmDialog, setShowConfirmDialog] = useState(false);
    const [pendingValues, setPendingValues] = useState(null);
    const { currencySymbol } = useSettings();

    const [customerId, setCustomerId] = useState(
        () => mode === "edit" && initialData ? String(initialData.customerId || "") : ""
    );
    const [projectId, setProjectId] = useState(
        () => mode === "edit" && initialData ? String(initialData.projectId || "") : ""
    );

    // LPO file state
    const [lpoFile, setLpoFile] = useState(null);
    const [currentLpoPath, setCurrentLpoPath] = useState(null);
    const [currentLpoName, setCurrentLpoName] = useState(null);

    // Timesheet attachments: several files, each with its own "signed timesheet" flag + date.
    // { key, filePath (stored url, null until uploaded), fileName, file (pending File), isSignedTimesheet, signatureDate }
    const [attachments, setAttachments] = useState([]);
    const updateAttachment = (key, patch) =>
        setAttachments((prev) => prev.map((a) => (a.key === key ? { ...a, ...patch } : a)));
    const removeAttachment = (key) => setAttachments((prev) => prev.filter((a) => a.key !== key));
    const addAttachmentFiles = (fileList) => {
        const files = Array.from(fileList || []);
        if (files.length === 0) return;
        setAttachments((prev) => [
            ...prev,
            ...files.map((file, i) => ({
                key: `new-${Date.now()}-${i}-${file.name}`,
                filePath: null,
                fileName: file.name,
                file,
                isSignedTimesheet: false,
                signatureDate: null,
            })),
        ]);
    };

    // OT/holiday multipliers frozen on the selected timesheet(s) — fed to the shared total formula.
    const [multipliers, setMultipliers] = useState({
        overtimeMultiplier: Number(initialData?.timesheet?.overtimeMultiplier || 1.5),
        holidayMultiplier: Number(initialData?.timesheet?.holidayMultiplier || 2.0),
    });
    const [items, setItems] = useState(
        () => mode === "edit" && initialData ? (initialData.items || []) : []
    );
    const [isLoadingPreview, setIsLoadingPreview] = useState(false);
    const [hasDetourBlocks, setHasDetourBlocks] = useState(
        () => mode === "edit" && initialData ? !!initialData.hasDetourBlocks : false
    );

    const form = useForm({
        resolver: zodResolver(invoiceSchema),
        defaultValues: mode === "edit" && initialData ? {
            timesheetIds: (initialData.timesheets?.length ? initialData.timesheets : (initialData.timesheetId ? [{ id: initialData.timesheetId }] : []))
                .map((t) => String(t.id)),
            date: initialData.date ? new Date(initialData.date) : new Date(),
            dueDate: initialData.dueDate ? new Date(initialData.dueDate) : null,
            notes: initialData.notes || "",
            lpoNumber: initialData.lpoNumber || "",
            adjustmentAmount: initialData.adjustmentAmount || 0,
            adjustmentNote: initialData.adjustmentNote || "",
            terms: initialData.terms || "",
        } : {
            timesheetIds: [],
            date: new Date(),
            dueDate: null,
            notes: "",
            lpoNumber: "",
            adjustmentAmount: 0,
            adjustmentNote: "",
            terms: "",
        },
    });

    // Queries
    const { data: invoiceSettings } = useQuery({
        queryKey: ["invoice-settings"],
        queryFn: async () => {
            const res = await fetch("/api/settings/invoice");
            if (!res.ok) throw new Error("Failed to fetch invoice settings");
            return res.json();
        }
    });

    const { data: companySettings } = useQuery({
        queryKey: ["company-settings"],
        queryFn: async () => {
            const res = await fetch("/api/settings/company");
            if (!res.ok) throw new Error("Failed to fetch company settings");
            return res.json();
        }
    });

    const { data: timesheets = [], isLoading: isLoadingTimesheets } = useQuery({
        queryKey: ["timesheets", { uninvoiced: true }],
        queryFn: async () => {
            const res = await fetch("/api/timesheets?uninvoiced=true");
            if (!res.ok) throw new Error("Failed to fetch timesheets");
            return res.json();
        },
        enabled: mode === "create"
    });

    // Extract unique customers who have pending timesheets
    const uniqueCustomers = Array.from(
        new Map(
            timesheets
                .filter(t => t.customerId && t.customer)
                .map(t => [t.customerId, { id: t.customerId, companyName: t.customer.companyName }])
        ).values()
    ).sort((a, b) => a.companyName.localeCompare(b.companyName));

    // Extract unique projects who have pending timesheets under the selected customer
    const filteredProjects = Array.from(
        new Map(
            timesheets
                .filter(t => t.customerId?.toString() === customerId && t.projectId && t.project)
                .map(t => [t.projectId, { id: t.projectId, name: t.project.name }])
        ).values()
    ).sort((a, b) => a.name.localeCompare(b.name));

    // Filter timesheets by customer AND project — a project must be explicitly selected (not
    // just "not yet chosen" or the literal "all" placeholder) before any timesheet can match, or
    // picking a customer alone would surface every one of that customer's timesheets across
    // every project, mixed together, before the Project field has narrowed anything.
    const filteredTimesheets = timesheets.filter(t => {
        const matchCustomer = t.customerId?.toString() === customerId;
        const matchProject = !!projectId && projectId !== "all" && t.projectId?.toString() === projectId;
        return matchCustomer && matchProject;
    });

    const handleCustomerChange = (val) => {
        setCustomerId(val);
        setProjectId("");
        form.setValue("timesheetIds", []);
    };

    const handleProjectChange = (val) => {
        setProjectId(val);
        form.setValue("timesheetIds", []);
    };

    // Side effect to set default due date when settings load
    useEffect(() => {
        if (invoiceSettings?.defaultDueDays && mode === "create") {
            form.setValue("dueDate", addDays(new Date(), invoiceSettings.defaultDueDays));
        }
    }, [invoiceSettings, form, mode]);

    const selectedTimesheetIds = form.watch("timesheetIds") || [];
    const selectedTimesheets = mode === "edit"
        ? (initialData?.timesheets?.length ? initialData.timesheets : (initialData?.timesheet ? [initialData.timesheet] : []))
        : timesheets.filter(t => selectedTimesheetIds.includes(t.id.toString()));
    // Kept for the few spots (dialog copy, etc.) that only ever want "a" representative
    // timesheet — the first selected one.
    const selectedTimesheet = selectedTimesheets[0] || null;

    // Stable dependency for the preview-fetch effect below — a plain array literal is a new
    // reference every render, which would refetch on every keystroke elsewhere in the form.
    const selectedTimesheetIdsKey = selectedTimesheetIds.join(",");

    // Fetch timesheet preview items (Create Mode) — combines ALL selected timesheets into one
    // preview/invoice; the aggregation naturally merges same-vehicle/operator usage across
    // periods (see fetchAndAggregateTimesheetLines's own doc comment).
    useEffect(() => {
        if (selectedTimesheetIdsKey && mode === "create") {
            setIsLoadingPreview(true);
            fetch(`/api/invoices/preview?timesheetIds=${selectedTimesheetIdsKey}`)
                .then(res => res.json())
                .then(data => {
                    setItems(data.items || []);
                    setMultipliers({
                        overtimeMultiplier: Number(data.overtimeMultiplier || 1.5),
                        holidayMultiplier: Number(data.holidayMultiplier || 2.0),
                    });
                    setHasDetourBlocks(!!data.hasDetourBlocks);
                    // Non-blocking: lines billing 0 (zero/missing rate) and incompatible timesheet mixes.
                    if (Array.isArray(data.warnings) && data.warnings.length > 0) {
                        toast.warning("Please review before saving", { description: data.warnings.slice(0, 4).join("\n") });
                    }
                    if (data.lpoNumber) {
                        form.setValue("lpoNumber", data.lpoNumber);
                    }
                    if (data.lpoAttachmentPath) {
                        setCurrentLpoPath(data.lpoAttachmentPath);
                        setCurrentLpoName(data.lpoAttachmentName);
                    }
                })
                .catch(err => {
                    console.error("Failed to fetch invoice preview", err);
                    toast.error("Failed to fetch invoice preview");
                })
                .finally(() => {
                    setIsLoadingPreview(false);
                });
        } else if (mode === "create") {
            setItems([]);
        }
    }, [selectedTimesheetIdsKey, mode, form]);

    // Auto-select timesheet if defaultTimesheetId prop is provided (Create Mode) — e.g. arriving
    // from the Dashboard's "Create Invoice" link for one specific timesheet.
    useEffect(() => {
        if (mode === "create" && defaultTimesheetId && timesheets.length > 0) {
            const found = timesheets.find(t => t.id.toString() === defaultTimesheetId.toString());
            if (found) {
                setCustomerId(String(found.customerId || ""));
                setProjectId(String(found.projectId || ""));
                form.setValue("timesheetIds", [String(found.id)]);
            }
        }
    }, [defaultTimesheetId, timesheets, mode, form]);

    // Initialize Edit Mode attachment/signature state (these can stay in useEffect as they don't affect Select rendering)
    useEffect(() => {
        if (mode === "edit" && initialData) {
            setCurrentLpoPath(initialData.lpoAttachmentPath || null);
            setCurrentLpoName(initialData.lpoAttachmentName || null);
            const initialAttachments = Array.isArray(initialData.attachments)
                ? initialData.attachments
                : (initialData.attachmentPath ? [{ filePath: initialData.attachmentPath, fileName: initialData.attachmentName, isSignedTimesheet: initialData.isSignedTimesheet, signatureDate: initialData.signatureDate }] : []);
            setAttachments(initialAttachments.map((a, i) => ({
                key: `saved-${a.id ?? i}-${a.filePath}`,
                filePath: a.filePath,
                fileName: a.fileName || null,
                file: null,
                isSignedTimesheet: !!a.isSignedTimesheet,
                signatureDate: a.signatureDate ? new Date(a.signatureDate) : null,
            })));
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Dynamic Options lists supporting Edit mode override
    const displayCustomers = mode === "edit" && initialData?.customer
        ? [initialData.customer]
        : uniqueCustomers;

    const displayProjects = mode === "edit" && initialData?.project
        ? [initialData.project]
        : filteredProjects;

    const displayTimesheets = mode === "edit"
        ? (initialData?.timesheets?.length ? initialData.timesheets : (initialData?.timesheet ? [initialData.timesheet] : []))
        : filteredTimesheets;

    const formatPeriod = (start, end) => {
        try {
            return `(${format(new Date(start), "MMM d")} - ${format(new Date(end), "MMM d")})`;
        } catch (e) {
            return "";
        }
    };

    const handleUnitPriceChange = (index, value) => {
        const newItems = [...items];
        const val = parseFloat(value) || 0;
        newItems[index].unitPrice = val;
        // Same per-blockType formula the server uses on create and edit-save.
        newItems[index].total = computeInvoiceItemTotal(
            { ...newItems[index], unitPrice: val },
            { overtimeMultiplier: multipliers.overtimeMultiplier, holidayMultiplier: multipliers.holidayMultiplier }
        );
        setItems(newItems);
    };

    // Calculate live totals
    const subtotal = items.reduce((sum, item) => sum + Number(item.total || 0), 0);
    const enableVat = mode === "edit" ? !!initialData?.vatEnabled : !!companySettings?.enableVat;
    const vatPercentage = mode === "edit" ? Number(initialData?.vatPercentage || 0) : Number(companySettings?.vatPercentage || 0);
    const vatAmount = enableVat ? (subtotal * vatPercentage) / 100 : 0;
    const adjustmentAmount = Number(form.watch("adjustmentAmount") || 0);
    const grandTotal = subtotal + vatAmount + adjustmentAmount;

    function onSubmit(values) {
        if (!customerId) {
            toast.error("Validation Error", { description: "Customer is required" });
            return;
        }
        if (!projectId || projectId === "all") {
            toast.error("Validation Error", { description: "Project is required" });
            return;
        }
        setPendingValues(values);
        setShowConfirmDialog(true);
    }

    const { mutate: saveInvoice, isPending: isSaving } = useMutation({
        mutationFn: async (values) => {
            let lpoPath = currentLpoPath;
            let lpoName = currentLpoName;

            const uploadTo = async (file, folder) => {
                const fd = new FormData();
                fd.append("file", file);
                fd.append("folder", folder);
                const upRes = await fetch("/api/upload", { method: "POST", body: fd });
                if (!upRes.ok) throw new Error(`Failed to upload ${file.name}`);
                const { url } = await upRes.json();
                return url;
            };

            // Edit mode: the invoice id is already known, so upload straight into its folder.
            if (mode === "edit") {
                if (lpoFile) {
                    lpoPath = await uploadTo(lpoFile, `invoice/${initialData.id}/lpo`);
                    lpoName = lpoFile.name;
                }
            }

            // Uploads any pending files into the invoice's folder; returns the API list shape.
            const resolveAttachments = async (invoiceId) => {
                const out = [];
                for (const a of attachments) {
                    const filePath = a.file ? await uploadTo(a.file, `invoice/${invoiceId}/signed`) : a.filePath;
                    if (!filePath) continue;
                    out.push({
                        filePath,
                        fileName: a.fileName || (a.file ? a.file.name : null),
                        isSignedTimesheet: a.isSignedTimesheet ? 1 : 0,
                        signatureDate: a.isSignedTimesheet && a.signatureDate ? a.signatureDate.toISOString() : null,
                    });
                }
                return out;
            };

            const bodyPayload = {
                timesheetIds: values.timesheetIds.map(Number),
                date: values.date,
                dueDate: values.dueDate,
                notes: values.notes,
                lpoNumber: values.lpoNumber || null,
                lpoAttachmentPath: lpoPath,
                lpoAttachmentName: lpoName,
                adjustmentAmount: Number(values.adjustmentAmount || 0),
                adjustmentNote: values.adjustmentNote || null,
                // Edit: the full attachment list (replaces the stored set). Create: files are
                // attached after the invoice exists (follow-up PATCH below); the explicit nulls
                // stop the API copying the timesheet's own scan onto the new invoice.
                ...(mode === "edit"
                    ? { attachments: await resolveAttachments(initialData.id) }
                    : { attachmentPath: null, attachmentName: null, isSignedTimesheet: 0, signatureDate: null }),
                terms: values.terms || null,
                items: items.map(item => ({
                    description: item.description,
                    blockType: item.blockType || null,
                    labourMode: item.labourMode || null,
                    vehicleId: item.vehicleId || null,
                    detourBlockId: item.detourBlockId || null,
                    quantity: Number(item.quantity || 0),
                    unitPrice: Number(item.unitPrice || 0),
                    regularHours: Number(item.regularHours || 0),
                    overtimeHours: Number(item.overtimeHours || 0),
                    holidayHours: Number(item.holidayHours || 0),
                    billedHours: item.billedHours != null ? Number(item.billedHours) : null,
                    days: Number(item.days || 0),
                })),
            };

            const url = mode === "edit" ? `/api/invoices/${initialData.id}` : "/api/invoices";
            const method = mode === "edit" ? "PUT" : "POST";

            const response = await fetch(url, {
                method: method,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(bodyPayload),
            });

            if (!response.ok) {
                const error = await response.json();
                throw new Error(error.error || `Failed to ${mode === "edit" ? "update" : "create"} invoice`);
            }

            const data = await response.json();

            // Create mode: the invoice id only exists after creation, so upload now
            // (into its real folder) and attach the paths with a follow-up PATCH.
            if (mode !== "edit" && (lpoFile || attachments.length > 0)) {
                const invoiceId = data.invoiceId;
                if (lpoFile) {
                    lpoPath = await uploadTo(lpoFile, `invoice/${invoiceId}/lpo`);
                    lpoName = lpoFile.name;
                }
                const attachmentList = await resolveAttachments(invoiceId);
                const attachRes = await fetch(`/api/invoices/${invoiceId}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        action: "update-attachment",
                        lpoAttachmentPath: lpoPath,
                        lpoAttachmentName: lpoName,
                        attachments: attachmentList,
                        lpoNumber: values.lpoNumber || null,
                    }),
                });
                if (!attachRes.ok) {
                    const err = await attachRes.json().catch(() => ({}));
                    toast.error("Invoice created, but attachments were not saved", { description: err.error || "Edit the invoice to attach them again." });
                }
            }

            return data;
        },
        onSuccess: async (data) => {
            toast.success(mode === "edit" ? "Invoice updated successfully" : "Invoice created successfully");
            await Promise.all([
                queryClient.invalidateQueries({
                    queryKey: ["invoices"],
                    refetchType: "all",
                }),
                queryClient.invalidateQueries({
                    queryKey: ["timesheets"],
                    refetchType: "all",
                }),
                queryClient.invalidateQueries({
                    queryKey: ["uninvoiced-timesheets"],
                    refetchType: "all",
                })
            ]);
            router.refresh();
            router.push(`/invoices/${mode === "edit" ? initialData.id : data.invoiceId}`);
        },
        onError: (error) => {
            console.error(error);
            toast.error(error.message);
        },
        onSettled: () => {
            setShowConfirmDialog(false);
        }
    });

    async function handleConfirm() {
        if (!pendingValues) return;
        saveInvoice(pendingValues);
    }

    const dialogTitle = mode === "edit" ? "Save Invoice Changes?" : "Create Invoice?";
    const dialogDescription = mode === "edit"
        ? "This will update the invoice details, unit prices, adjustments, and attachments. Are you sure you want to continue?"
        : `This will CREATE an invoice and LOCK the selected timesheet${selectedTimesheets.length > 1 ? "s" : ""}. The timesheet items will be frozen and cannot be edited. Are you sure you want to continue?`;

    return (
        <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8 pb-24">
                <div className="space-y-8">
                    {/* Invoice Details */}
                    <FormCard title="Invoice Details" description="Select customer, project, and timesheet to generate an invoice." icon={FileText}>
                        <div className="space-y-4">
                            <div className="space-y-2">
                                <FormLabel>Customer <span className="text-red-500">*</span></FormLabel>
                                <Select value={customerId} onValueChange={handleCustomerChange} disabled={mode === "edit" || isLoadingTimesheets}>
                                    <FormControl>
                                        <SelectTrigger>
                                            <SelectValue placeholder={isLoadingTimesheets ? "Loading..." : "Select Customer"} />
                                        </SelectTrigger>
                                    </FormControl>
                                    <SelectContent>
                                        {displayCustomers.length === 0 ? (
                                            <SelectItem value="none" disabled>No pending customers found</SelectItem>
                                        ) : (
                                            displayCustomers.map((c) => (
                                                <SelectItem key={c.id} value={c.id.toString()}>
                                                    {c.companyName}
                                                </SelectItem>
                                            ))
                                        )}
                                    </SelectContent>
                                </Select>
                                {customerId && (() => {
                                    const selectedCustomer = displayCustomers.find(c => c.id.toString() === customerId);
                                    return selectedCustomer ? (
                                        <p className="text-xs text-muted-foreground">
                                            Selected: <CustomerLink customerId={selectedCustomer.id}>{selectedCustomer.companyName}</CustomerLink>
                                        </p>
                                    ) : null;
                                })()}
                            </div>

                            <div className="space-y-2">
                                <FormLabel>Project <span className="text-red-500">*</span></FormLabel>
                                <Select value={projectId} onValueChange={handleProjectChange} disabled={mode === "edit" || !customerId}>
                                    <FormControl>
                                        <SelectTrigger>
                                            <SelectValue placeholder={!customerId ? "Select Customer First" : "Select Project"} />
                                        </SelectTrigger>
                                    </FormControl>
                                    <SelectContent>
                                        {displayProjects.map((p) => (
                                            <SelectItem key={p.id} value={p.id.toString()}>
                                                {p.name}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                {projectId && projectId !== "all" && (() => {
                                    const selectedProject = displayProjects.find(p => p.id.toString() === projectId);
                                    return selectedProject ? (
                                        <p className="text-xs text-muted-foreground">
                                            Selected: <ProjectLink projectId={selectedProject.id}>{selectedProject.name}</ProjectLink>
                                        </p>
                                    ) : null;
                                })()}
                            </div>

                            <FormField control={form.control} name="timesheetIds" render={({ field }) => {
                                const hasProject = !!projectId && projectId !== "all";
                                const triggerDisabled = mode === "edit" || !customerId || !hasProject;
                                const selectedCount = (field.value || []).length;
                                let triggerLabel;
                                if (!customerId) triggerLabel = "Select Customer First";
                                else if (!hasProject) triggerLabel = "Select Project First";
                                else if (selectedCount === 0) triggerLabel = "Select Timesheet(s)";
                                else {
                                    const codes = displayTimesheets
                                        .filter((ts) => (field.value || []).includes(ts.id.toString()))
                                        .map((ts) => ts.timesheetCode);
                                    triggerLabel = selectedCount > 2 ? `${selectedCount} timesheets selected` : codes.join(", ");
                                }
                                return (
                                    <FormItem>
                                        <FormLabel>Timesheet(s) <span className="text-red-500">*</span></FormLabel>
                                        <Popover>
                                            <PopoverTrigger asChild>
                                                <FormControl>
                                                    <button
                                                        type="button"
                                                        disabled={triggerDisabled}
                                                        className="flex h-9 w-full items-center justify-between rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs disabled:cursor-not-allowed disabled:opacity-50"
                                                    >
                                                        <span className={selectedCount === 0 ? "text-muted-foreground" : ""}>{triggerLabel}</span>
                                                        <ChevronDown className="h-4 w-4 opacity-50 shrink-0" />
                                                    </button>
                                                </FormControl>
                                            </PopoverTrigger>
                                            <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                                                <div className="max-h-48 overflow-y-auto divide-y">
                                                    {displayTimesheets.length === 0 ? (
                                                        <div className="px-3 py-4 text-sm text-muted-foreground text-center">No pending timesheets found</div>
                                                    ) : (
                                                        displayTimesheets.map((ts) => {
                                                            const idStr = ts.id.toString();
                                                            const checked = (field.value || []).includes(idStr);
                                                            return (
                                                                <label key={ts.id} className={`flex items-center gap-2 px-3 py-2 text-sm ${mode === "edit" ? "" : "cursor-pointer hover:bg-muted/40"}`}>
                                                                    <Checkbox
                                                                        checked={checked}
                                                                        disabled={mode === "edit"}
                                                                        onCheckedChange={(isChecked) => {
                                                                            const current = field.value || [];
                                                                            field.onChange(isChecked ? [...current, idStr] : current.filter((v) => v !== idStr));
                                                                        }}
                                                                    />
                                                                    <span>{ts.timesheetCode} {ts.periodStart ? formatPeriod(ts.periodStart, ts.periodEnd) : ""}</span>
                                                                </label>
                                                            );
                                                        })
                                                    )}
                                                </div>
                                            </PopoverContent>
                                        </Popover>
                                        {selectedCount > 0 && (
                                            <p className="text-xs text-muted-foreground">
                                                Selected: {displayTimesheets
                                                    .filter((ts) => (field.value || []).includes(ts.id.toString()))
                                                    .map((ts, i, arr) => (
                                                        <span key={ts.id}>
                                                            <TimesheetLink timesheetId={ts.id}>{ts.timesheetCode}</TimesheetLink>
                                                            {i < arr.length - 1 ? ", " : ""}
                                                        </span>
                                                    ))}
                                            </p>
                                        )}
                                        {mode === "create" && (
                                            <FormDescription>
                                                Only approved timesheets that are not yet invoiced are shown. Select one or more from the
                                                same project to combine them into a single invoice.
                                            </FormDescription>
                                        )}
                                        <FormMessage />
                                    </FormItem>
                                );
                            }}/>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <FormField control={form.control} name="date" render={({ field }) => (
                                    <FormItem className="flex flex-col">
                                        <FormLabel>Invoice Date <span className="text-red-500">*</span></FormLabel>
                                        <FormControl>
                                            <FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="Select invoice date" disabled={mode === "edit"}/>
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}/>

                                <FormField control={form.control} name="dueDate" render={({ field }) => (
                                    <FormItem className="flex flex-col">
                                        <FormLabel>Due Date</FormLabel>
                                        <FormControl>
                                            <FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="Select due date"/>
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}/>
                            </div>

                            <FormField control={form.control} name="notes" render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Notes</FormLabel>
                                    <FormControl>
                                        <Textarea placeholder="Additional notes for the client..." className="resize-none font-sans" {...field}/>
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}/>
                        </div>
                    </FormCard>

                    {/* Invoice Preview & Items */}
                    <Card className="border border-border bg-card shadow-xs rounded-xl">
                        <CardHeader className="pb-3 border-b">
                            <CardTitle className="text-base flex items-center gap-2">
                                <FileText className="h-4 w-4" />
                                Invoice Preview & Items
                            </CardTitle>
                            <CardDescription>
                                {selectedTimesheet ? "Review and adjust unit prices." : (mode === "edit" ? "Items are shown individually so you can edit rates." : "Select a timesheet to load preview.")}
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="pt-6">
                            {isLoadingPreview ? (
                                <div className="h-60 flex flex-col items-center justify-center text-muted-foreground bg-muted/10 rounded-md border-2 border-dashed">
                                    <Loader2 className="h-10 w-10 mb-2 animate-spin text-muted-foreground" />
                                    <p>Loading invoice items...</p>
                                </div>
                            ) : items.length > 0 ? (
                                <div className="space-y-6">
                                    {selectedTimesheet && (
                                        <div className="grid grid-cols-2 gap-4 text-sm bg-muted/20 p-4 rounded-xl border">
                                            <div className="space-y-1">
                                                <span className="text-muted-foreground block text-xs uppercase tracking-wider">Customer</span>
                                                <span className="font-semibold block">{selectedTimesheet.customer?.companyName || "N/A"}</span>
                                            </div>

                                            <div className="space-y-1">
                                                <span className="text-muted-foreground block text-xs uppercase tracking-wider">Project</span>
                                                <span className="font-semibold block">{selectedTimesheet.project?.name || "N/A"}</span>
                                            </div>

                                            <div className="space-y-1 col-span-2">
                                                <span className="text-muted-foreground block text-xs uppercase tracking-wider">
                                                    {selectedTimesheets.length > 1 ? "Combined Period" : "Timesheet Period"}
                                                </span>
                                                <span className="font-semibold block">
                                                    {selectedTimesheet.periodStart ? (() => {
                                                        const starts = selectedTimesheets.map(t => new Date(t.periodStart).getTime());
                                                        const ends = selectedTimesheets.map(t => new Date(t.periodEnd).getTime());
                                                        return `${format(new Date(Math.min(...starts)), "MMM d, yyyy")} - ${format(new Date(Math.max(...ends)), "MMM d, yyyy")}`;
                                                    })() : "N/A"}
                                                </span>
                                            </div>

                                            {selectedTimesheets.length > 1 && (
                                                <div className="space-y-1 col-span-2">
                                                    <span className="text-muted-foreground block text-xs uppercase tracking-wider">Timesheets ({selectedTimesheets.length})</span>
                                                    <span className="font-semibold block">
                                                        {selectedTimesheets.map(t => t.timesheetCode).join(", ")}
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    <div className="rounded-xl border overflow-hidden">
                                        <Table>
                                            <TableHeader className="bg-muted/40">
                                                <TableRow>
                                                    <TableHead className="w-[35%] text-xs font-semibold">Description</TableHead>
                                                    <TableHead className="text-right w-[10%] text-xs font-semibold">Reg</TableHead>
                                                    <TableHead className="text-right w-[10%] text-xs font-semibold">OT</TableHead>
                                                    <TableHead className="text-right w-[10%] text-xs font-semibold">Hol</TableHead>
                                                    <TableHead className="text-right w-[10%] text-xs font-semibold">Qty</TableHead>
                                                    <TableHead className="text-right w-[10%] text-xs font-semibold">Day</TableHead>
                                                    <TableHead className="text-right w-[15%] text-xs font-semibold">Unit Price</TableHead>
                                                    <TableHead className="text-right w-[10%] text-xs font-semibold">Total</TableHead>
                                                </TableRow>
                                            </TableHeader>
                                            <TableBody>
                                                {items.map((item, idx) => (
                                                    <TableRow key={idx} className="hover:bg-muted/40">
                                                        <TableCell className="font-medium text-xs break-words max-w-[200px] leading-relaxed">
                                                            {item.description}
                                                        </TableCell>
                                                        <TableCell className="text-right text-xs text-muted-foreground">
                                                            {item.regularHours || 0}
                                                            {item.blockType === "VEHICLE" && item.billedHours != null
                                                                && Math.abs(Number(item.billedHours) - (Number(item.regularHours || 0) + Number(item.overtimeHours || 0) + Number(item.holidayHours || 0))) > 0.001 && (
                                                                <div className="text-[10px] text-amber-600 dark:text-amber-500">
                                                                    billed {Number(item.billedHours).toFixed(1)}h
                                                                </div>
                                                            )}
                                                        </TableCell>
                                                        <TableCell className="text-right text-xs text-muted-foreground">
                                                            {item.overtimeHours || 0}
                                                        </TableCell>
                                                        <TableCell className="text-right text-xs text-muted-foreground">
                                                            {item.holidayHours || 0}
                                                        </TableCell>
                                                        <TableCell className="text-right text-xs font-medium">
                                                            {Number(item.quantity || 0).toFixed(2)}
                                                        </TableCell>
                                                        <TableCell className="text-right text-xs font-medium">
                                                            {item.days || 0}
                                                        </TableCell>
                                                        <TableCell className="text-right">
                                                            <div className="flex items-center justify-end gap-1">
                                                                <span className="text-xs text-muted-foreground">{currencySymbol}</span>
                                                                <Input
                                                                    type="number"
                                                                    step="0.01"
                                                                    value={item.unitPrice}
                                                                    onChange={(e) => handleUnitPriceChange(idx, e.target.value)}
                                                                    className="h-8 w-20 text-right text-xs px-1.5 rounded-md"
                                                                />
                                                            </div>
                                                        </TableCell>
                                                        <TableCell className="text-right text-xs font-semibold">
                                                            <span className="inline-flex justify-end items-center gap-1">
                                                                <CurrencySymbol symbol={currencySymbol} />
                                                                {Number(item.total || 0).toFixed(2)}
                                                            </span>
                                                        </TableCell>
                                                    </TableRow>
                                                ))}
                                            </TableBody>
                                        </Table>
                                    </div>
                                    {hasDetourBlocks && (
                                        <div className="text-xs text-muted-foreground/70 italic mt-2">
                                            * Important: For Detour blocks with bundle billing disabled, vehicles & operators are billed at hourly rates, whereas materials & labours are billed at daily rates.
                                        </div>
                                    )}
                                    {items.some(item => item.blockType === "VEHICLE" && item.billedHours != null
                                        && Math.abs(Number(item.billedHours) - (Number(item.regularHours || 0) + Number(item.overtimeHours || 0) + Number(item.holidayHours || 0))) > 0.001) && (
                                        <div className="text-xs text-muted-foreground/70 italic mt-2">
                                            * A "billed" figure under Reg means that vehicle bills a full day's rent under Daily billing despite a shorter actual worked day — the Total above is already calculated from that day-rate rule, not from the Reg hours shown.
                                        </div>
                                    )}

                                    <div className="flex flex-col items-end gap-2 pt-4 border-t mt-4">
                                        <div className="flex justify-between w-64 text-sm">
                                            <span className="text-muted-foreground">Subtotal:</span>
                                            <span className="font-medium flex items-center gap-1">
                                                <CurrencySymbol symbol={currencySymbol} />
                                                {subtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                        {enableVat && (
                                            <div className="flex justify-between w-64 text-sm">
                                                <span className="text-muted-foreground">VAT ({vatPercentage}%):</span>
                                                <span className="font-medium flex items-center gap-1">
                                                    <CurrencySymbol symbol={currencySymbol} />
                                                    {vatAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </span>
                                            </div>
                                        )}
                                        {adjustmentAmount !== 0 && (
                                            <div className="flex justify-between w-64 text-sm">
                                                <span className="text-muted-foreground">Adjustment:</span>
                                                <span className={`font-semibold flex items-center gap-1 ${adjustmentAmount < 0 ? 'text-green-600' : 'text-amber-600'}`}>
                                                    {adjustmentAmount < 0 ? "-" : "+"}
                                                    <CurrencySymbol symbol={currencySymbol} />
                                                    {Math.abs(adjustmentAmount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </span>
                                            </div>
                                        )}
                                        <div className="flex justify-between w-64 text-base font-bold border-t pt-2 mt-1">
                                            <span>Total Due:</span>
                                            <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                                                <CurrencySymbol symbol={currencySymbol} />
                                                {grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                    </div>

                                    {mode === "create" && (
                                        <div className="bg-amber-50 dark:bg-amber-900/10 p-4 rounded-xl border border-amber-200 dark:border-amber-800/60 text-sm mt-6">
                                            <p className="font-semibold text-amber-800 dark:text-amber-200 flex items-center gap-2">
                                                <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse"></span>
                                                Important
                                            </p>
                                            <ul className="list-disc list-inside mt-2 space-y-1 text-amber-700/80 dark:text-amber-300/80 ml-1">
                                                <li>Creating this invoice will <strong>LOCK</strong> the timesheet{selectedTimesheets.length > 1 ? "s" : ""} ({selectedTimesheets.map(t => t.timesheetCode).join(", ") || "selected"}).</li>
                                                <li>To edit {selectedTimesheets.length > 1 ? "these timesheets" : "the timesheet"} later, you must delete this invoice.</li>
                                            </ul>
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <div className="h-60 flex flex-col items-center justify-center text-muted-foreground bg-muted/10 rounded-md border-2 border-dashed">
                                    <FileText className="h-10 w-10 mb-2 opacity-20" />
                                    <p>No timesheet selected or no items found</p>
                                </div>
                            )}
                        </CardContent>
                    </Card>

                    {/* LPO Details */}
                    <FormCard title="LPO Details" description="Attach or modify the client's Local Purchase Order." icon={FileText}>
                        <div className="space-y-4">
                            <FormField control={form.control} name="lpoNumber" render={({ field }) => (
                                <FormItem>
                                    <FormLabel>LPO Number</FormLabel>
                                    <FormControl>
                                        <Input {...field} placeholder="e.g. LPO-2025-001" value={field.value || ""} />
                                    </FormControl>
                                    <FormDescription>This carries over from the project/timesheet.</FormDescription>
                                    <FormMessage />
                                </FormItem>
                            )} />

                            <FormItem>
                                <FormLabel>LPO Document</FormLabel>
                                <div className="flex flex-col gap-2">
                                    {(currentLpoPath || lpoFile) && (
                                        <div className="flex items-center gap-2 text-sm border rounded-md p-2 bg-muted/40">
                                            <Paperclip className="h-4 w-4 text-muted-foreground shrink-0" />
                                            <span className="truncate flex-1 text-muted-foreground">
                                                {lpoFile ? lpoFile.name : currentLpoName || currentLpoPath?.split("/").pop()}
                                            </span>
                                            <Button type="button" variant="ghost" size="icon" className="h-6 w-6 shrink-0"
                                                onClick={() => { setCurrentLpoPath(null); setCurrentLpoName(null); setLpoFile(null); }}>
                                                <X className="h-3 w-3" />
                                            </Button>
                                        </div>
                                    )}
                                    {!currentLpoPath && !lpoFile && (
                                        <Button type="button" variant="outline" className="w-full"
                                            onClick={() => lpoFileInputRef.current?.click()}>
                                            <Upload className="mr-2 h-4 w-4" /> Upload LPO Document
                                        </Button>
                                    )}
                                    {(currentLpoPath || lpoFile) && (
                                        <Button type="button" variant="outline" size="sm" className="w-fit"
                                            onClick={() => lpoFileInputRef.current?.click()}>
                                            <Upload className="mr-2 h-3 w-3" /> Replace File
                                        </Button>
                                    )}
                                    <input
                                        ref={lpoFileInputRef}
                                        type="file"
                                        className="hidden"
                                        accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"
                                        onChange={(e) => { setLpoFile(e.target.files?.[0] || null); e.target.value = ""; }}
                                    />
                                </div>
                                <FormDescription>PDF or document, up to 10 MB.</FormDescription>
                            </FormItem>
                        </div>
                    </FormCard>

                    {/* Terms & Conditions */}
                    <FormCard title="Terms & Conditions" description="Define the terms and conditions for this invoice." icon={FileText}>
                        <div className="space-y-4">
                            <FormField control={form.control} name="terms" render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Terms & Conditions</FormLabel>
                                    <FormControl>
                                        <Textarea placeholder="Payment terms, delivery conditions, etc..." className="resize-none font-sans" rows={3} {...field} value={field.value || ""} />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}/>
                        </div>
                    </FormCard>

                    {/* Invoice Adjustment */}
                    <FormCard title="Invoice Adjustment" description="Add a positive or negative adjustment to the final total." icon={FileText}>
                        <div className="space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <FormField control={form.control} name="adjustmentAmount" render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Adjustment Amount ({currencySymbol})</FormLabel>
                                        <FormControl>
                                            <Input type="number" step="0.01" {...field} placeholder="0.00" />
                                        </FormControl>
                                        <FormDescription>Use negative numbers (e.g. -500) for discounts.</FormDescription>
                                        <FormMessage />
                                    </FormItem>
                                )} />

                                <FormField control={form.control} name="adjustmentNote" render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Adjustment Note</FormLabel>
                                        <FormControl>
                                            <Textarea {...field} placeholder="e.g. Goodwill discount" className="resize-none font-sans" rows={2} value={field.value || ""} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )} />
                            </div>
                        </div>
                    </FormCard>

                    {/* Timesheet attachments (several; each can be marked as a signed timesheet) */}
                    <FormCard title="Timesheet Attachments" description="Attach one or more client timesheets. Mark each signed copy." icon={FileCheck}>
                        <div className="space-y-3">
                            {attachments.length === 0 && (
                                <p className="text-sm text-muted-foreground italic">No files attached.</p>
                            )}
                            {attachments.map((a) => (
                                <div key={a.key} className="border rounded-md p-3 bg-muted/40 space-y-3">
                                    <div className="flex items-center gap-2 text-sm">
                                        <Paperclip className={`h-4 w-4 shrink-0 ${a.isSignedTimesheet ? "text-green-500" : "text-muted-foreground"}`} />
                                        <span className="truncate flex-1 text-muted-foreground" title={a.fileName || a.filePath || ""}>
                                            {a.fileName || a.filePath?.split("/").pop()}
                                            {a.file && <span className="ml-2 text-xs italic">(uploads on save)</span>}
                                        </span>
                                        {a.filePath && !a.file && (
                                            <a href={a.filePath} target="_blank" rel="noopener noreferrer" aria-label="Open file">
                                                <ExternalLink className="h-4 w-4 text-muted-foreground hover:text-primary" />
                                            </a>
                                        )}
                                        <Button type="button" variant="ghost" size="icon" className="h-6 w-6 shrink-0" aria-label="Remove file"
                                            onClick={() => removeAttachment(a.key)}>
                                            <X className="h-3 w-3" />
                                        </Button>
                                    </div>
                                    <div className="flex items-center gap-4 flex-wrap">
                                        <div className="flex items-center gap-2">
                                            <Checkbox
                                                id={`signed-${a.key}`}
                                                checked={a.isSignedTimesheet}
                                                onCheckedChange={(v) => updateAttachment(a.key, { isSignedTimesheet: !!v, ...(v ? {} : { signatureDate: null }) })}
                                            />
                                            <Label htmlFor={`signed-${a.key}`} className="text-sm font-normal cursor-pointer select-none">
                                                This is a signed timesheet
                                            </Label>
                                        </div>
                                        {a.isSignedTimesheet && (
                                            <div className="flex items-center gap-2">
                                                <Label className="text-sm text-muted-foreground whitespace-nowrap">Signature Date</Label>
                                                <FormattedDatePicker
                                                    value={a.signatureDate}
                                                    onChange={(d) => updateAttachment(a.key, { signatureDate: d })}
                                                    placeholder="Select date"
                                                />
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ))}
                            <Button type="button" variant="outline" className="w-full"
                                onClick={() => attachmentFileInputRef.current?.click()}>
                                <Upload className="mr-2 h-4 w-4" /> {attachments.length > 0 ? "Add More Files" : "Upload Timesheets"}
                            </Button>
                            <input
                                ref={attachmentFileInputRef}
                                type="file"
                                multiple
                                className="hidden"
                                accept=".pdf,.jpg,.jpeg,.png"
                                onChange={(e) => { addAttachmentFiles(e.target.files); e.target.value = ""; }}
                            />
                            <p className="text-sm text-muted-foreground">PDF or image, up to 10 MB each. You can select several files at once.</p>
                        </div>
                    </FormCard>
                </div>

                <StickyFooter isSaving={isSaving} cancelLink="/invoices" saveLabel={mode === "edit" ? "Save Changes" : "Create Invoice"} />
            </form>

            <AlertDialog open={showConfirmDialog} onOpenChange={setShowConfirmDialog}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{dialogTitle}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {dialogDescription}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={(e) => {
                            e.preventDefault();
                            handleConfirm();
                        }} className="bg-emerald-600 hover:bg-emerald-700">
                            Continue
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </Form>
    );
}