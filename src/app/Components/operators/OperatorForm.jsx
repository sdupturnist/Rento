"use client";
import { useState, useEffect } from "react";
import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Plus, Trash2, User, FileText, Banknote, ShieldCheck } from "lucide-react";
import { Button } from "@/app/Components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, } from "@/app/Components/ui/form";
import { Input } from "@/app/Components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, } from "@/app/Components/ui/select";
import { Textarea } from "@/app/Components/ui/textarea";
import { toast } from "sonner";
import { FormCard } from "@/app/Components/ui/form-card";
import { StickyFooter } from "@/app/Components/ui/sticky-footer";
import { useRouter } from "next/navigation";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { DIAL_CODES, COUNTRY_TO_DIAL } from "@/app/lib/phone-codes";
import { useUploadCleanup } from "@/app/lib/hooks/useUploadCleanup";
import { MasterConfigNotice } from "@/app/Components/common/MasterConfigNotice";

const operatorSchema = z.object({
    // Identification
    name: z.string().min(1, "Name is required"),
    nationalityId: z.coerce.number().optional().nullable(),
    phoneCountryCode: z.string().default("+971"),
    phoneNumber: z.string({ required_error: "Phone number is required" }).min(1, "Phone number is required"),
    email: z.string().email().optional().nullable().or(z.literal("")),
    address: z.string().optional().nullable(),
    experienceYears: z.coerce.number().min(0, "Experience cannot be negative").optional().nullable(),
    // License
    licenseNumber: z.string({ required_error: "License number is required" }).min(1, "License number is required"),
    licenseIssueDate: z.date().optional().nullable(),
    licenseExpiry: z.date({ required_error: "Expiry date is required", invalid_type_error: "Expiry date is required" }),
    licenseTypeId: z.coerce.number().min(1, "License Type is required"),
    // Status
    status: z.enum(["ACTIVE", "INACTIVE", "DISABLED", "BLOCKED", "ON_LEAVE"]),
    // Financial
    baseRateType: z.literal("HOURLY"),
    hourlyRate: z.coerce.number().min(0, "Rate cannot be negative"),
    // Documents
    documents: z.array(z.object({
        documentTypeId: z.coerce.number().min(1, "Document Type is required"),
        name: z.string().optional().nullable(), // Optional override
        url: z.string().min(1, "File required"),
        expiryDate: z.date().optional().nullable(),
    })).optional().nullable(),
}).refine((data) => {
    // Validate license expiry is after issue date if both are provided
    if (data.licenseIssueDate && data.licenseExpiry) {
        return data.licenseExpiry > data.licenseIssueDate;
    }
    return true;
}, {
    message: "License expiry date must be after issue date",
    path: ["licenseExpiry"],
}).refine((data) => {
    // Warn if license expiry is in the past (but allow saving)
    // This is a soft validation - we'll show a warning but allow the save
    return true;
}, {
    message: "License has expired",
    path: ["licenseExpiry"],
});

// Marker for a document row whose file hasn't been uploaded yet (create mode,
// no record id to scope the storage folder to — see handleFileUpload).
const PENDING_UPLOAD = "__pending_upload__";

export function OperatorForm({ initialData }) {
    const router = useRouter();
    const queryClient = useQueryClient();
    const [pendingDocFiles, setPendingDocFiles] = useState({});

    // Queries for config data
    const { data: nationalities = [] } = useQuery({
        queryKey: ["config", "nationalities"],
        queryFn: () => fetch("/api/config/nationalities").then(res => res.json()),
        staleTime: 5 * 60 * 1000,
    });

    const { data: licenseTypes = [], isLoading: licenseTypesLoading } = useQuery({
        queryKey: ["config", "license-types"],
        queryFn: () => fetch("/api/config/license-types").then(res => res.json()),
        staleTime: 5 * 60 * 1000,
    });

    const { data: docTypes = [] } = useQuery({
        queryKey: ["config", "operator-doc-types"],
        queryFn: () => fetch("/api/config/operator-doc-types").then(res => res.json()),
        staleTime: 5 * 60 * 1000,
    });

    const { data: settings } = useQuery({
        queryKey: ["settings", "company"],
        queryFn: () => fetch("/api/settings/company").then(res => res.json()),
        staleTime: 60 * 60 * 1000,
    });

    const defaultDialCode = COUNTRY_TO_DIAL[settings?.country] || "+971";

    const [uploading, setUploading] = useState(false);
    const { trackUpload, commit: commitUploads } = useUploadCleanup();

    const form = useForm({
        resolver: zodResolver(operatorSchema),
        defaultValues: (initialData ? {
            ...initialData,
            nationalityId: initialData.nationalityId || null,
            phoneCountryCode: initialData.phoneCountryCode || "+971",
            phoneNumber: initialData.phoneNumber || "",
            email: initialData.email || "",
            address: initialData.address || "",
            experienceYears: initialData.experienceYears || null,
            licenseNumber: initialData.licenseNumber || "",
            licenseIssueDate: initialData.licenseIssueDate ? new Date(initialData.licenseIssueDate) : null,
            licenseExpiry: initialData.licenseExpiry ? new Date(initialData.licenseExpiry) : null,
            documents: initialData.documents?.map((d) => ({
                ...d,
                expiryDate: d.expiryDate ? new Date(d.expiryDate) : null
            })) || []
        } : {
            status: "ACTIVE",
            baseRateType: "HOURLY",
            hourlyRate: 0,
            phoneCountryCode: defaultDialCode,
            documents: [],
        }),
    });

    const { fields, append, remove } = useFieldArray({
        control: form.control,
        name: "documents",
    });

    useEffect(() => {
        if (!initialData && settings?.country) {
            const code = COUNTRY_TO_DIAL[settings.country] || "+971";
            if (!form.getValues("phoneCountryCode") || form.getValues("phoneCountryCode") === "+971") {
                form.setValue("phoneCountryCode", code);
            }
        }
    }, [settings, initialData, form]);

    const { mutate: saveOperator, isPending: isSaving } = useMutation({
        mutationFn: async (data) => {
            const documents = data.documents?.map((d) => ({
                ...d,
                expiryDate: d.expiryDate ? d.expiryDate.toISOString() : null,
            })) || [];
            const basePayload = {
                ...data,
                licenseIssueDate: data.licenseIssueDate?.toISOString(),
                licenseExpiry: data.licenseExpiry?.toISOString(),
            };

            // Create mode with documents still awaiting upload: create the
            // operator first (without those rows), upload each file into the
            // real operator/<id>/attachments folder, then finalize the list.
            if (!initialData && Object.keys(pendingDocFiles).length > 0) {
                const readyDocuments = documents.filter((d) => d.url !== PENDING_UPLOAD);

                const createRes = await fetch("/api/operators", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ ...basePayload, documents: readyDocuments }),
                });
                if (!createRes.ok) {
                    const err = await createRes.json();
                    throw new Error(err.message || "Failed to save");
                }
                const operator = await createRes.json();

                const finalDocuments = [...readyDocuments];
                for (const [index, doc] of documents.entries()) {
                    if (doc.url !== PENDING_UPLOAD) continue;
                    const fieldId = fields[index]?.id;
                    const file = fieldId ? pendingDocFiles[fieldId] : null;
                    if (!file) continue;
                    const fd = new FormData();
                    fd.append("file", file);
                    fd.append("folder", `operator/${operator.id}/attachments`);
                    const upRes = await fetch("/api/upload", { method: "POST", body: fd });
                    if (upRes.ok) {
                        const { url } = await upRes.json();
                        finalDocuments.push({ ...doc, url });
                    } else {
                        toast.error(`Failed to upload "${doc.name || "document"}" — re-add it by editing the operator.`);
                    }
                }

                if (finalDocuments.length !== readyDocuments.length) {
                    await fetch(`/api/operators/${operator.id}`, {
                        method: "PUT",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ ...basePayload, documents: finalDocuments }),
                    });
                }

                return operator;
            }

            const url = initialData ? `/api/operators/${initialData.id}` : "/api/operators";
            const method = initialData ? "PUT" : "POST";
            const res = await fetch(url, {
                method,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...basePayload, documents }),
            });
            if (!res.ok) {
                const err = await res.json();
                throw new Error(err.message || "Failed to save");
            }
            commitUploads(documents.map((d) => d.url));
            return res.json();
        },
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ["operators"], refetchType: "all" });
            toast.success(initialData ? "Operator updated" : "Operator created");
            if (initialData) await queryClient.invalidateQueries({ queryKey: ["operator", initialData.id] });
            router.push(initialData ? `/operators/${initialData.id}` : "/operators");
            router.refresh();
        },
        onError: (error) => {
            toast.error(error.message || "An error occurred");
        }
    });

    const onSubmit = (data) => {
        saveOperator(data);
    };
    const handleFileUpload = async (e, index, fieldId) => {
        const file = e.target.files?.[0];
        if (!file)
            return;

        // No operator id yet — defer the actual upload until save, so the
        // file lands under the real operator/<id>/attachments folder instead
        // of a throwaway "new" placeholder.
        if (!initialData?.id) {
            setPendingDocFiles((prev) => ({ ...prev, [fieldId]: file }));
            form.setValue(`documents.${index}.url`, PENDING_UPLOAD);
            return;
        }

        setUploading(true);
        const formData = new FormData();
        formData.append("file", file);
        formData.append("folder", `operator/${initialData.id}/attachments`);
        try {
            const res = await fetch("/api/upload", {
                method: "POST",
                body: formData,
            });
            if (res.ok) {
                const { url } = await res.json();
                trackUpload(url);
                form.setValue(`documents.${index}.url`, url);
                toast.success("File uploaded");
            }
            else {
                toast.error("Upload failed");
            }
        }
        catch (error) {
            toast.error("Upload error");
        }
        finally {
            setUploading(false);
        }
    };
    const showLicenseTypeNotice = !initialData && !licenseTypesLoading && licenseTypes.length === 0;

    return (<Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit, (errors) => {
            console.error("Form Validation Errors:", errors);
            toast.error("Please check the form for errors.");
        })} className="space-y-8 pb-24">

                {showLicenseTypeNotice && (
                    <MasterConfigNotice
                        message="License Types have not been configured yet. Please add one in Master Settings before adding an operator."
                        href="/settings?tab=master&sub=operator&subtab=licenses"
                    />
                )}

                {/* Identification */}
                <FormCard title="Operator Details" description="Personal information." icon={User}>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <FormField control={form.control} name="name" render={({ field }) => (<FormItem>
                                <FormLabel>Full Name <span className="text-red-500">*</span></FormLabel>
                                <FormControl><Input {...field} value={field.value ?? ""} placeholder="Mohammad Al-Mansoori"/></FormControl>
                                <FormMessage />
                            </FormItem>)}/>

                        <FormField control={form.control} name="nationalityId" render={({ field }) => (<FormItem>
                                <FormLabel>Nationality</FormLabel>
                                <Select onValueChange={field.onChange} value={field.value?.toString()}>
                                    <FormControl>
                                        <SelectTrigger>
                                            <SelectValue placeholder="Select nationality"/>
                                        </SelectTrigger>
                                    </FormControl>
                                    <SelectContent>
                                        {nationalities.map((n) => (<SelectItem key={n.id} value={String(n.id)}>{n.name}</SelectItem>))}
                                    </SelectContent>
                                </Select>
                                <FormMessage />
                            </FormItem>)}/>

                        <FormItem>
                            <FormLabel>Phone Number <span className="text-red-500">*</span></FormLabel>
                            <div className="flex gap-2">
                                <FormField control={form.control} name="phoneCountryCode" render={({ field }) => (
                                    <Select onValueChange={field.onChange} value={field.value}>
                                        <FormControl>
                                            <SelectTrigger className="w-44 shrink-0">
                                                <SelectValue />
                                            </SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            {DIAL_CODES.map(d => (
                                                <SelectItem key={d.code} value={d.code}>{d.label}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                )} />
                                <FormField control={form.control} name="phoneNumber" render={({ field }) => (
                                    <FormControl>
                                        <Input {...field} value={field.value ?? ""} placeholder="501234567" className="flex-1" />
                                    </FormControl>
                                )} />
                            </div>
                            <FormMessage>{form.formState.errors.phoneNumber?.message}</FormMessage>
                        </FormItem>

                        <FormField control={form.control} name="experienceYears" render={({ field }) => (<FormItem>
                                <FormLabel>Years of Experience</FormLabel>
                                <FormControl><Input type="number" {...field} value={field.value ?? ""}/></FormControl>
                                <FormMessage />
                            </FormItem>)}/>

                        <div className="md:col-span-2">
                            <FormField control={form.control} name="address" render={({ field }) => (<FormItem>
                                    <FormLabel>Address</FormLabel>
                                    <FormControl><Textarea {...field} value={field.value ?? ""} rows={3} /></FormControl>
                                    <FormMessage />
                                </FormItem>)}/>
                        </div>
                    </div>
                </FormCard>

                {/* License Details */}
                <FormCard title="License Details" description="Driving license information." icon={ShieldCheck}>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <FormField control={form.control} name="licenseTypeId" render={({ field }) => (<FormItem>
                                <FormLabel>License Type <span className="text-red-500">*</span></FormLabel>
                                <Select onValueChange={field.onChange} value={field.value?.toString()}>
                                    <FormControl>
                                        <SelectTrigger>
                                            <SelectValue placeholder="Select type"/>
                                        </SelectTrigger>
                                    </FormControl>
                                    <SelectContent>
                                        {licenseTypes.map((l) => (<SelectItem key={l.id} value={String(l.id)}>{l.name}</SelectItem>))}
                                    </SelectContent>
                                </Select>
                                <FormMessage />
                            </FormItem>)}/>

                        <FormField control={form.control} name="licenseNumber" render={({ field }) => (<FormItem>
                                <FormLabel>License Number <span className="text-red-500">*</span></FormLabel>
                                <FormControl><Input {...field} value={field.value ?? ""}/></FormControl>
                                <FormMessage />
                            </FormItem>)}/>

                        <FormField control={form.control} name="licenseIssueDate" render={({ field }) => (<FormItem className="flex flex-col">
                                <FormLabel>Issue Date</FormLabel>
                                <FormattedDatePicker value={field.value || undefined} onChange={field.onChange}/>
                                <FormMessage />
                            </FormItem>)}/>

                        <FormField control={form.control} name="licenseExpiry" render={({ field }) => (<FormItem className="flex flex-col">
                                <FormLabel>Expiry Date <span className="text-red-500">*</span></FormLabel>
                                <FormattedDatePicker value={field.value || undefined} onChange={field.onChange}/>
                                <FormMessage />
                            </FormItem>)}/>
                    </div>
                </FormCard>

                {/* Status & Rate */}
                <FormCard title="Status & Financials" description="Current status and rates." icon={Banknote}>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <FormField control={form.control} name="status" render={({ field }) => (<FormItem>
                                <FormLabel>Operator Status</FormLabel>
                                <Select onValueChange={field.onChange} defaultValue={field.value}>
                                    <FormControl>
                                        <SelectTrigger>
                                            <SelectValue placeholder="Select status"/>
                                        </SelectTrigger>
                                    </FormControl>
                                    <SelectContent>
                                        <SelectItem value="ACTIVE">Active</SelectItem>
                                        <SelectItem value="INACTIVE">Inactive</SelectItem>
                                        <SelectItem value="DISABLED">Disabled</SelectItem>
                                        <SelectItem value="BLOCKED">Blocked</SelectItem>
                                        <SelectItem value="ON_LEAVE">On Leave</SelectItem>
                                    </SelectContent>
                                </Select>
                                <FormMessage />
                            </FormItem>)}/>

                        <div className="grid grid-cols-2 gap-4">
                            <FormField control={form.control} name="baseRateType" render={({ field }) => (<FormItem>
                                    <FormLabel>Rate Type</FormLabel>
                                    <Select disabled defaultValue="HOURLY">
                                        <FormControl>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Hourly"/>
                                            </SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            <SelectItem value="HOURLY">Hourly</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <FormMessage />
                                </FormItem>)}/>

                            <FormField control={form.control} name="hourlyRate" render={({ field }) => (<FormItem>
                                    <FormLabel>Hourly Rate</FormLabel>
                                    <FormControl><Input type="number" {...field}/></FormControl>
                                    <FormMessage />
                                </FormItem>)}/>
                        </div>
                    </div>
                </FormCard>

                {/* Documents */}
                <FormCard title="Documents (Optional)" description="Upload operator specific documents." icon={FileText}>
                    <div className="space-y-4">
                        {fields.map((field, index) => (
                            <div key={field.id} className="border border-border p-4 rounded-lg bg-muted/30 space-y-4">
                                {/* Row 1: Document type + delete button */}
                                <div className="flex items-start gap-3">
                                    <div className="flex-1 min-w-0">
                                        <FormLabel className="text-xs">Document Type</FormLabel>
                                        <Select 
                                            onValueChange={(val) => {
                                                form.setValue(`documents.${index}.documentTypeId`, Number(val));
                                                form.clearErrors(`documents.${index}.documentTypeId`);
                                            }} 
                                            value={form.watch(`documents.${index}.documentTypeId`) ? String(form.watch(`documents.${index}.documentTypeId`)) : undefined}
                                        >
                                            <SelectTrigger className="w-full h-9">
                                                <SelectValue placeholder="Select type"/>
                                            </SelectTrigger>
                                            <SelectContent>
                                                {docTypes.map((dt) => (<SelectItem key={dt.id} value={String(dt.id)}>{dt.name}</SelectItem>))}
                                            </SelectContent>
                                        </Select>
                                        {form.formState.errors.documents?.[index]?.documentTypeId && (
                                            <p className="text-[11px] text-red-500 mt-1">
                                                {form.formState.errors.documents[index].documentTypeId.message}
                                            </p>
                                        )}
                                    </div>
                                    <Button type="button" variant="ghost" size="icon" onClick={() => remove(index)} className="hover:bg-red-100 dark:hover:bg-red-500/15 hover:text-red-600 h-9 w-9 shrink-0 mt-5">
                                        <Trash2 className="h-4 w-4"/>
                                    </Button>
                                </div>
                                {/* Row 2: File upload + expiry date */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div>
                                        <FormLabel className="text-xs">Upload File</FormLabel>
                                        <Input type="file" onChange={(e) => handleFileUpload(e, index, field.id)} disabled={uploading} className="text-xs h-9 cursor-pointer file:cursor-pointer file:border-0 file:bg-muted file:text-xs file:font-semibold file:h-full file:mr-3 file:px-4 file:text-foreground hover:file:bg-accent file:transition-colors p-0 overflow-hidden"/>
                                        {form.watch(`documents.${index}.url`) === PENDING_UPLOAD && (
                                            <p className="text-[10px] text-amber-600 mt-1 truncate">Selected — will upload when you save</p>
                                        )}
                                        {form.watch(`documents.${index}.url`) && form.watch(`documents.${index}.url`) !== PENDING_UPLOAD && (
                                            <p className="text-[10px] text-green-600 mt-1 truncate">
                                                Uploaded: {form.watch(`documents.${index}.url`).split("/").pop()}
                                            </p>
                                        )}
                                        {form.formState.errors.documents?.[index]?.url && (
                                            <p className="text-[11px] text-red-500 mt-1">
                                                {form.formState.errors.documents[index].url.message}
                                            </p>
                                        )}
                                    </div>
                                    <div>
                                        <FormLabel className="text-xs">Expiry (Optional)</FormLabel>
                                        <FormattedDatePicker value={form.watch(`documents.${index}.expiryDate`) || undefined} onChange={(date) => form.setValue(`documents.${index}.expiryDate`, date)}/>
                                    </div>
                                </div>
                            </div>
                        ))}

                        <Button type="button" variant="outline" size="sm" onClick={() => append({ documentTypeId: 0, name: "", url: "", expiryDate: null })} className="mt-2">
                            <Plus className="mr-2 h-4 w-4"/> Add Document
                        </Button>
                    </div>
                </FormCard>

                <StickyFooter isSaving={isSaving} isLoading={uploading} cancelLink="/operators"/>
            </form>
        </Form>);
}
