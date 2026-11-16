"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Plus, Trash2, X, AlertTriangle, Calendar, Truck, Paperclip, Lock, Package, HardHat, Triangle, User, ChevronDown } from "lucide-react";
import { Button } from "@/app/Components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from "@/app/Components/ui/form";
import { Input } from "@/app/Components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";
import { Checkbox } from "@/app/Components/ui/checkbox";
import { Switch } from "@/app/Components/ui/switch";
import { Textarea } from "@/app/Components/ui/textarea";
import { Badge } from "@/app/Components/ui/badge";
import { toast } from "sonner";
import { FormCard } from "@/app/Components/ui/form-card";
import { StickyFooter } from "@/app/Components/ui/sticky-footer";
import { useRouter } from "next/navigation";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { shiftInterval, intervalsOverlap, isValidShiftDuration, isValidShiftTimeString, computeShiftStartAt, formatShiftLabel } from "@/app/lib/shift-utils";
import { useUploadCleanup } from "@/app/lib/hooks/useUploadCleanup";
import { MasterConfigNotice } from "@/app/Components/common/MasterConfigNotice";
import Link from "next/link";
import { format } from "date-fns";
import { CustomerLink } from "@/app/Components/customers/CustomerLink";
import { ProjectLink } from "@/app/Components/projects/ProjectLink";
import { VehicleLink } from "@/app/Components/vehicles/VehicleLink";
import { OperatorLink } from "@/app/Components/operators/OperatorLink";
import { MaterialLink } from "@/app/Components/materials/MaterialLink";
import { LabourLink } from "@/app/Components/labours/LabourLink";
import { DetourTemplateLink } from "@/app/Components/detour-templates/DetourTemplateLink";
import { AssignmentLink } from "@/app/Components/assignments/AssignmentLink";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/app/Components/ui/dropdown-menu";

// Marker for an attachment row whose file hasn't been uploaded yet (create
// mode, no record id to scope the storage folder to — see handleFileUpload).
const PENDING_UPLOAD = "__pending_upload__";

const attachmentSchema = z.object({
    name: z.string().min(1, "Attachment name required"),
    url: z.string().min(1, "File required"),
    remarks: z.string().optional().nullable(),
});

const blockSchema = z.object({
    id: z.coerce.number().optional(),
    blockType: z.enum(["VEHICLE", "OPERATOR", "MATERIAL", "LABOUR", "DETOUR"]).default("VEHICLE"),
    vehicleId: z.coerce.number().nullable().optional(),
    operatorId: z.coerce.number().nullable().optional(),
    withOperator: z.coerce.boolean().default(false),
    workType: z.string().nullable().optional(),
    materialId: z.coerce.number().nullable().optional(),
    labourTypeId: z.coerce.number().nullable().optional(),
    quantity: z.coerce.number().nullable().optional(),
    detourTemplateId: z.coerce.number().nullable().optional(),
    defaultHours: z.coerce.number().nullable().optional(),
    bundleBilling: z.coerce.boolean().default(false),
    bundlePrice: z.coerce.number().nullable().optional(),
    detourChildren: z.array(z.object({
        id: z.coerce.number().optional(),
        blockType: z.enum(["VEHICLE", "OPERATOR", "MATERIAL", "LABOUR"]),
        vehicleId: z.coerce.number().nullable().optional(),
        operatorId: z.coerce.number().nullable().optional(),
        withOperator: z.coerce.boolean().default(false),
        workType: z.string().nullable().optional(),
        materialId: z.coerce.number().nullable().optional(),
        labourTypeId: z.coerce.number().nullable().optional(),
        quantity: z.coerce.number().nullable().optional(),
        billingCycle: z.enum(["HOURLY", "DAILY"]).nullable().optional(),
        enableAutoTimeLogs: z.coerce.boolean().default(true),
        plannedOvertimeHours: z.coerce.number().default(0),
        includeWeekendsForAutoLogs: z.coerce.boolean().default(false),
    })).optional().default([]),
    startDate: z.coerce.date({ message: "Start date required" }),
    endDate: z.coerce.date({ message: "End date required" }),
    billingCycle: z.enum(["HOURLY", "DAILY"]).nullable().optional(),
    enableAutoTimeLogs: z.coerce.boolean().default(true),
    plannedOvertimeHours: z.coerce.number().min(0).max(24).default(0),
    includeWeekendsForAutoLogs: z.coerce.boolean().default(false),
    hasTimeLogs: z.boolean().optional(),
    status: z.string().optional(),
    isTimedShift: z.coerce.boolean().default(false),
    shiftStartTime: z.string().nullable().optional(),
    shiftDurationHours: z.coerce.number().nullable().optional(),
}).refine(b => !b.isTimedShift || isValidShiftTimeString(b.shiftStartTime), {
    message: "A valid shift start time is required for a timed shift.",
    path: ["shiftStartTime"],
}).refine(b => !b.isTimedShift || isValidShiftDuration(b.shiftDurationHours), {
    message: "Shift duration must be greater than 0 and at most 24 hours.",
    path: ["shiftDurationHours"],
});

const assignmentSchema = z.object({
    customerId: z.coerce.number().nullable().optional(),
    projectId: z.coerce.number().nullable().optional(),
    quoteId: z.coerce.number().nullable().optional(),
    isInternal: z.coerce.boolean().default(false),
    startDate: z.coerce.date({ message: "Start date required" }),
    endDate: z.coerce.date({ message: "End date required" }),
    billingCycle: z.enum(["HOURLY", "DAILY"]).default("HOURLY"),
    status: z.enum(["DRAFT", "ACTIVE", "COMPLETED"]).default("ACTIVE"),
    enableAutoTimeLogs: z.coerce.boolean().default(true),
    blocks: z.array(blockSchema).min(1, "At least one block required"),
    attachments: z.array(attachmentSchema).optional().nullable(),
}).refine(d => d.isInternal || (d.customerId != null && d.customerId > 0), {
    message: "Customer is required for non-internal assignments",
    path: ["customerId"],
}).refine(d => d.isInternal || (d.projectId != null && d.projectId > 0), {
    message: "Project is required for non-internal assignments",
    path: ["projectId"],
});

const parseDate = (val) => {
    if (!val) return null;
    if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
    const d = new Date(val);
    if (!isNaN(d.getTime())) return d;
    const dmyMatch = String(val).match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
    if (dmyMatch) {
        const date = new Date(parseInt(dmyMatch[3]), parseInt(dmyMatch[2]) - 1, parseInt(dmyMatch[1]), 12, 0, 0);
        if (!isNaN(date.getTime())) return date;
    }
    return null;
};

const normalizeAttachmentRows = (attachments) => {
    if (!Array.isArray(attachments)) return undefined;
    return attachments
        .map(a => ({ ...a, name: a?.name ?? "", url: a?.url ?? "", remarks: a?.remarks ?? "" }))
        .filter(a => a.name.trim() || a.url.trim());
};

const normalizeFormValues = (values) => {
    const parentStart = parseDate(values.startDate);
    const parentEnd = parseDate(values.endDate);
    return {
        ...values,
        startDate: parentStart || values.startDate,
        endDate: parentEnd || values.endDate,
        attachments: normalizeAttachmentRows(values.attachments),
        blocks: Array.isArray(values.blocks)
            ? values.blocks.map((block) => ({
                ...block,
                startDate: parseDate(block.startDate) || parentStart || block.startDate,
                endDate: parseDate(block.endDate) || parentEnd || block.endDate,
                withOperator: Boolean(block.withOperator),
                enableAutoTimeLogs: Boolean(block.enableAutoTimeLogs),
                includeWeekendsForAutoLogs: Boolean(block.includeWeekendsForAutoLogs),
                detourChildren: (block.detourChildren || []).map(c => ({
                    ...c,
                    withOperator: Boolean(c.withOperator),
                    enableAutoTimeLogs: Boolean(c.enableAutoTimeLogs),
                    includeWeekendsForAutoLogs: Boolean(c.includeWeekendsForAutoLogs),
                })),
            }))
            : values.blocks,
    };
};

const BLOCK_TYPE_META = {
    VEHICLE: { label: "Vehicle Block", icon: Truck, color: "blue" },
    OPERATOR: { label: "Operator Block", icon: User, color: "purple" },
    MATERIAL: { label: "Material Block", icon: Package, color: "amber" },
    LABOUR: { label: "Labour Block", icon: HardHat, color: "green" },
    DETOUR: { label: "Detour Service", icon: Triangle, color: "orange" },
};

function defaultBlockForType(type, settings, watchStartDate) {
    const base = {
        blockType: type,
        startDate: watchStartDate || undefined,
        endDate: watchStartDate || undefined,
        enableAutoTimeLogs: Boolean(settings?.defaultEnableAutoTimeLogs ?? true),
        plannedOvertimeHours: 0,
        includeWeekendsForAutoLogs: Boolean(settings?.includeWeekendsForAutoLogs ?? false),
        hasTimeLogs: false,
        detourChildren: [],
        isTimedShift: false,
        shiftStartTime: null,
        shiftDurationHours: null,
    };
    if (type === "VEHICLE") return { ...base, withOperator: Boolean(settings?.defaultWithOperator ?? false), billingCycle: null };
    if (type === "OPERATOR") return { ...base, billingCycle: null };
    if (type === "MATERIAL") return { ...base, quantity: 1, enableAutoTimeLogs: true };
    if (type === "LABOUR") return { ...base, quantity: 1, enableAutoTimeLogs: true };
    if (type === "DETOUR") return { ...base, defaultHours: 8, bundleBilling: false, billingCycle: null, withOperator: false };
    return base;
}

export function AssignmentForm({ initialData, canSplit = false }) {
    const router = useRouter();
    const queryClient = useQueryClient();
    const formId = initialData ? `assignment-form-${initialData.id}` : "assignment-form-new";

    const [customers, setCustomers] = useState([]);
    const [projects, setProjects] = useState([]);
    // Quotations for the selected customer + project (optional link).
    const [quoteOptions, setQuoteOptions] = useState([]);
    const [quoteOptionsLoading, setQuoteOptionsLoading] = useState(false);
    const [vehicles, setVehicles] = useState([]);
    const [operators, setOperators] = useState([]);
    const [materials, setMaterials] = useState([]);
    const [labours, setLabours] = useState([]);
    // Global labour mode only decides what NEW blocks look like; existing blocks follow their labour row.
    const [labourSettings, setLabourSettings] = useState({ labourMode: "QUANTITY", labourOtEnabled: true });
    const [workTypes, setWorkTypes] = useState([]);

    const [masterDataLoaded, setMasterDataLoaded] = useState(false);

    const { data: detourTemplates = [], isLoading: detourTemplatesLoading } = useQuery({
        queryKey: ["detour-templates"],
        queryFn: async () => {
            const res = await fetch("/api/detour-templates", { cache: "no-store" });
            if (!res.ok) return [];
            const data = await res.json();
            return data.filter(t => t.status === "ACTIVE");
        },
        staleTime: 0,
        refetchOnMount: "always",
    });
    const [uploading, setUploading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [pendingAttachmentFiles, setPendingAttachmentFiles] = useState({});
    const { trackUpload, commit: commitUploads } = useUploadCleanup();
    const [settings, setSettings] = useState(null);
    const [conflicts, setConflicts] = useState({});

    const form = useForm({
        resolver: zodResolver(assignmentSchema),
        defaultValues: initialData ? {
            customerId: initialData.customerId ?? undefined,
            projectId: initialData.projectId ?? undefined,
            quoteId: initialData.quoteId ?? null,
            isInternal: initialData.isInternal ?? false,
            startDate: new Date(initialData.startDate),
            endDate: new Date(initialData.endDate),
            billingCycle: initialData.billingCycle,
            status: initialData.status,
            enableAutoTimeLogs: initialData.enableAutoTimeLogs != null ? !!initialData.enableAutoTimeLogs : true,
            blocks: (initialData.blocks || []).map(b => ({
                id: b.id,
                blockType: b.blockType ?? "VEHICLE",
                vehicleId: b.vehicleId ?? undefined,
                operatorId: b.operatorId ?? undefined,
                withOperator: !!b.withOperator,
                workType: b.workType ?? undefined,
                materialId: b.materialId ?? undefined,
                labourTypeId: b.labourTypeId ?? undefined,
                quantity: b.quantity ?? undefined,
                detourTemplateId: b.detourTemplateId ?? undefined,
                defaultHours: b.defaultHours ?? 8,
                bundleBilling: !!b.bundleBilling,
                bundlePrice: b.bundlePrice ?? null,
                detourChildren: (b.detourChildren || []).map(c => ({
                    id: c.id,
                    blockType: c.blockType ?? "VEHICLE",
                    vehicleId: c.vehicleId ?? undefined,
                    operatorId: c.operatorId ?? undefined,
                    withOperator: !!c.withOperator,
                    workType: c.workType ?? undefined,
                    materialId: c.materialId ?? undefined,
                    labourTypeId: c.labourTypeId ?? undefined,
                    quantity: c.quantity ?? undefined,
                    billingCycle: c.billingCycle ?? undefined,
                    enableAutoTimeLogs: c.enableAutoTimeLogs != null ? !!c.enableAutoTimeLogs : true,
                    plannedOvertimeHours: c.plannedOvertimeHours ?? 0,
                    includeWeekendsForAutoLogs: !!c.includeWeekendsForAutoLogs,
                })),
                startDate: new Date(b.startDate),
                endDate: new Date(b.endDate),
                billingCycle: b.billingCycle ?? undefined,
                enableAutoTimeLogs: b.enableAutoTimeLogs != null ? !!b.enableAutoTimeLogs : true,
                plannedOvertimeHours: b.plannedOvertimeHours ?? 0,
                includeWeekendsForAutoLogs: !!b.includeWeekendsForAutoLogs,
                hasTimeLogs: !!b.hasTimeLogs,
                status: b.status ?? undefined,
                isTimedShift: !!b.isTimedShift,
                // TIME columns can come back from the API as "HH:MM:SS" — <input type="time"> wants "HH:MM".
                shiftStartTime: b.shiftStartTime ? String(b.shiftStartTime).slice(0, 5) : null,
                shiftDurationHours: b.shiftDurationHours ?? null,
            })),
            attachments: initialData.attachments || [],
        } : {
            quoteId: null,
            isInternal: false,
            billingCycle: "HOURLY",
            status: "ACTIVE",
            enableAutoTimeLogs: true,
            blocks: [],
            attachments: [],
        },
    });

    const { fields: blockFields, append: appendBlock, remove: removeBlock } = useFieldArray({
        control: form.control,
        name: "blocks",
        keyName: "_key",
    });

    const blockRefs = useRef([]);
    const prevBlockLengthRef = useRef(null);
    useEffect(() => {
        const prevLength = prevBlockLengthRef.current;
        prevBlockLengthRef.current = blockFields.length;
        // Keep in sync with blockFields — a remove() shifts every ref after the
        // removed index, and without truncating here a stale/detached node could
        // otherwise linger at the tail past the current length.
        blockRefs.current.length = blockFields.length;
        if (prevLength !== null && blockFields.length > prevLength) {
            const newIndex = blockFields.length - 1;
            // A newly-added block's conditional fields (withOperator/operatorId,
            // enableAutoTimeLogs's overtime+weekends pair, etc.) can still be growing
            // across several renders after this effect first fires — scrolling too
            // early computes "start" against that shorter, pre-growth layout, so the
            // resting scroll position lands past the block's actual top. Instead of
            // guessing a fixed number of frames to wait, poll the block's own height
            // every frame and only scroll once it's stayed unchanged for a few frames
            // in a row (i.e. layout has actually settled), with a bounded number of
            // attempts so this can't spin forever if something keeps the block resizing.
            let rafId;
            let lastHeight = -1;
            let stableFrames = 0;
            let attempts = 0;
            const STABLE_FRAMES_NEEDED = 4;
            const MAX_ATTEMPTS = 90; // ~1.5s at 60fps, well past any realistic settle time
            const tick = () => {
                const el = blockRefs.current[newIndex];
                if (!el) return;
                const height = el.getBoundingClientRect().height;
                if (height === lastHeight) {
                    stableFrames++;
                } else {
                    stableFrames = 0;
                    lastHeight = height;
                }
                attempts++;
                if (stableFrames >= STABLE_FRAMES_NEEDED || attempts >= MAX_ATTEMPTS) {
                    el.scrollIntoView({ behavior: "smooth", block: "start" });
                    return;
                }
                rafId = requestAnimationFrame(tick);
            };
            rafId = requestAnimationFrame(tick);
            return () => cancelAnimationFrame(rafId);
        }
    }, [blockFields.length]);
    const { fields: attachmentFields, append: appendAttachment, remove: removeAttachment } = useFieldArray({
        control: form.control,
        name: "attachments",
        keyName: "_key",
    });

    const watchCustomerId = form.watch("customerId");
    const watchIsInternal = form.watch("isInternal");
    const watchProjectId = form.watch("projectId");
    const watchStartDate = form.watch("startDate");
    const watchEndDate = form.watch("endDate");
    const watchBillingCycle = form.watch("billingCycle");

    useEffect(() => {
        const fetchData = async () => {
            try {
                const [cRes, vRes, oRes, sRes, mRes, lRes, lpRes, lsRes, wtRes] = await Promise.all([
                    fetch("/api/clients"),
                    fetch("/api/vehicles"),
                    fetch("/api/operators"),
                    fetch("/api/settings/assignment"),
                    fetch("/api/materials"),
                    fetch("/api/labours?mode=QUANTITY"),
                    fetch("/api/labours?mode=PERSON"),
                    fetch("/api/labours/settings"),
                    fetch("/api/settings/master/operator-work-types"),
                ]);
                if (cRes.ok) setCustomers(await cRes.json());
                if (vRes.ok) setVehicles((await vRes.json()).filter(v => v.status === "ACTIVE"));
                if (oRes.ok) setOperators((await oRes.json()).filter(o => o.status === "ACTIVE"));
                if (sRes.ok) {
                    const sd = await sRes.json();
                    setSettings(sd);
                    if (!initialData && sd.defaultBillingCycle) form.setValue("billingCycle", sd.defaultBillingCycle);
                }
                if (mRes.ok) setMaterials((await mRes.json()).filter(m => m.status === "ACTIVE"));
                // Both modes are loaded so a block saved in one mode still resolves after the global
                // mode is switched. Rows carry their own labourMode; the request mode is a fallback.
                const labourMap = new Map();
                for (const [res, mode] of [[lRes, "QUANTITY"], [lpRes, "PERSON"]]) {
                    if (!res.ok) continue;
                    const body = await res.json();
                    const list = Array.isArray(body) ? body : (body.data || []);
                    for (const l of list) {
                        // Inactive rows stay in the map so an existing block still resolves its own
                        // mode; they are hidden from the pickers (see options filters below).
                        labourMap.set(l.id, { ...l, labourMode: l.labourMode ?? mode, inactive: l.status !== "ACTIVE" });
                    }
                }
                setLabours([...labourMap.values()]);
                if (lsRes.ok) setLabourSettings(await lsRes.json());
                if (wtRes.ok) setWorkTypes(await wtRes.json());
            } catch (error) {
                console.error("Error loading form data:", error);
                toast.error("Failed to load form data");
            } finally {
                setMasterDataLoaded(true);
            }
        };
        fetchData();
    }, [initialData, form]);

    useEffect(() => {
        const loadProjects = async () => {
            if (watchCustomerId) {
                const res = await fetch(`/api/projects?customerId=${watchCustomerId}`);
                const data = await res.json();
                setProjects(data.filter(p => p.status === "ACTIVE"));
            } else {
                setProjects([]);
                form.setValue("projectId", undefined);
            }
        };
        loadProjects();
    }, [watchCustomerId, form]);

    // Load the customer's quotations for this project (plus customer-wide ones with no project).
    // The assignment's current link is always included so editing never drops it silently; a
    // selection that is not valid for the new customer/project is cleared.
    const watchQuoteId = form.watch("quoteId");
    useEffect(() => {
        let cancelled = false;
        if (watchIsInternal || !watchCustomerId) {
            setQuoteOptions([]);
            if (form.getValues("quoteId")) form.setValue("quoteId", null);
            return;
        }
        const qs = new URLSearchParams({ customerId: String(watchCustomerId) });
        if (watchProjectId) qs.set("projectId", String(watchProjectId));
        if (initialData?.quoteId) qs.set("includeId", String(initialData.quoteId));
        setQuoteOptionsLoading(true);
        fetch(`/api/assignments/quote-options?${qs}`)
            .then((res) => (res.ok ? res.json() : []))
            .then((list) => {
                if (cancelled) return;
                const options = Array.isArray(list) ? list : [];
                // The stored link only stays valid while customer + project are unchanged.
                const scopeUnchanged = initialData
                    && Number(initialData.customerId) === Number(watchCustomerId)
                    && Number(initialData.projectId) === Number(watchProjectId);
                const visible = options.filter((q) => {
                    if (q.id === initialData?.quoteId && !scopeUnchanged) {
                        return q.projectId == null || Number(q.projectId) === Number(watchProjectId);
                    }
                    return true;
                });
                setQuoteOptions(visible);
                const current = form.getValues("quoteId");
                if (current && !visible.some((q) => q.id === current)) form.setValue("quoteId", null);
            })
            .catch(() => { if (!cancelled) setQuoteOptions([]); })
            .finally(() => { if (!cancelled) setQuoteOptionsLoading(false); });
        return () => { cancelled = true; };
    }, [watchCustomerId, watchProjectId, watchIsInternal, initialData, form]);

    useEffect(() => {
        if (!initialData && watchProjectId) {
            const selectedProj = projects.find(p => p.id === watchProjectId);
            if (selectedProj?.billingCycle) {
                form.setValue("billingCycle", selectedProj.billingCycle);
            }
        }
    }, [watchProjectId, projects, form, initialData]);

    useEffect(() => {
        if (!initialData && watchIsInternal) {
            if (settings?.defaultBillingCycle) {
                form.setValue("billingCycle", settings.defaultBillingCycle);
            }
        }
    }, [watchIsInternal, settings, form, initialData]);

    const checkAvailability = useCallback(async (blockIndex) => {
        const block = form.getValues(`blocks.${blockIndex}`);
        if (!block.startDate || !block.endDate) return;
        const personLabour = block.blockType === "LABOUR" && block.labourTypeId
            && labours.find(l => l.id === block.labourTypeId)?.labourMode === "PERSON";
        if (!block.vehicleId && !block.operatorId && !personLabour) return;
        try {
            const res = await fetch("/api/assignments/check-availability", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    vehicleId: block.vehicleId,
                    operatorId: block.operatorId,
                    ...(personLabour ? {
                        labourTypeId: block.labourTypeId,
                        isTimedShift: !!block.isTimedShift,
                        shiftStartTime: block.shiftStartTime ?? null,
                        shiftDurationHours: block.shiftDurationHours ?? null,
                    } : {}),
                    startDate: block.startDate,
                    endDate: block.endDate,
                    includeWeekends: block.includeWeekendsForAutoLogs,
                    excludeAssignmentId: initialData?.id,
                }),
            });
            if (res.ok) {
                const data = await res.json();
                setConflicts(prev => ({ ...prev, [blockIndex]: data }));
            }
        } catch (e) {
            console.error("Availability check failed:", e);
        }
    }, [form, initialData, labours]);

    const handleFileUpload = async (file, fieldPrefix, fieldId) => {
        // No assignment id yet — defer the actual upload until save, so the
        // file lands under the real assignment/<id>/attachments folder
        // instead of a throwaway "new" placeholder.
        if (!initialData?.id) {
            setPendingAttachmentFiles((prev) => ({ ...prev, [fieldId]: file }));
            return PENDING_UPLOAD;
        }

        setUploading(true);
        const formData = new FormData();
        formData.append("file", file);
        formData.append("folder", `assignment/${initialData.id}/attachments`);
        try {
            const res = await fetch("/api/upload", { method: "POST", body: formData });
            if (res.ok) {
                const { url } = await res.json();
                trackUpload(url);
                return url;
            }
            toast.error("File upload failed");
            return null;
        } catch {
            toast.error("Error uploading file");
            return null;
        } finally {
            setUploading(false);
        }
    };

    const onSubmit = async (data) => {
        setIsSaving(true);
        try {
            const blocks = data.blocks.map(block => {
                const { hasTimeLogs, ...apiBlock } = block;
                return {
                    ...apiBlock,
                    startDate: block.startDate.toISOString(),
                    endDate: block.endDate.toISOString(),
                };
            });
            const basePayload = {
                ...data,
                startDate: data.startDate.toISOString(),
                endDate: data.endDate.toISOString(),
                blocks,
            };
            const attachments = data.attachments || [];

            // Create mode with attachments still awaiting upload: create the
            // assignment first (without those rows), upload each file into
            // the real assignment/<id>/attachments folder, then finalize.
            if (!initialData && Object.keys(pendingAttachmentFiles).length > 0) {
                const readyAttachments = attachments.filter(a => a.url !== PENDING_UPLOAD);

                const createRes = await fetch("/api/assignments", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ ...basePayload, attachments: readyAttachments }),
                });
                if (!createRes.ok) {
                    const error = await createRes.json();
                    toast.error(error.message || "Failed to save assignment");
                    return;
                }
                const assignment = await createRes.json();

                const finalAttachments = [...readyAttachments];
                for (const [index, att] of attachments.entries()) {
                    if (att.url !== PENDING_UPLOAD) continue;
                    const fieldId = attachmentFields[index]?._key;
                    const file = fieldId ? pendingAttachmentFiles[fieldId] : null;
                    if (!file) continue;
                    const fd = new FormData();
                    fd.append("file", file);
                    fd.append("folder", `assignment/${assignment.id}/attachments`);
                    const upRes = await fetch("/api/upload", { method: "POST", body: fd });
                    if (upRes.ok) {
                        const { url } = await upRes.json();
                        finalAttachments.push({ ...att, url });
                    } else {
                        toast.error(`Failed to upload "${att.name || "attachment"}" — re-add it by editing the assignment.`);
                    }
                }

                if (finalAttachments.length !== readyAttachments.length) {
                    await fetch(`/api/assignments/${assignment.id}`, {
                        method: "PUT",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ ...basePayload, attachments: finalAttachments }),
                    });
                }

                await queryClient.invalidateQueries({ queryKey: ["assignments"], refetchType: "all" });
                await queryClient.invalidateQueries({ queryKey: ["assignments-active"], refetchType: "all" });
                toast.success("Assignment created");
                router.refresh();
                router.push("/assignments");
                return;
            }

            const url = initialData ? `/api/assignments/${initialData.id}` : "/api/assignments";
            const method = initialData ? "PUT" : "POST";
            const res = await fetch(url, {
                method,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...basePayload, attachments }),
            });
            if (res.ok) {
                commitUploads(attachments.map((a) => a.url));
                await queryClient.invalidateQueries({ queryKey: ["assignments"], refetchType: "all" });
                await queryClient.invalidateQueries({ queryKey: ["assignments-active"], refetchType: "all" });
                toast.success(initialData ? "Assignment updated" : "Assignment created");
                router.refresh();
                router.push("/assignments");
            } else {
                const error = await res.json();
                toast.error(error.message || "Failed to save assignment");
            }
        } catch {
            toast.error("An error occurred");
        } finally {
            setIsSaving(false);
        }
    };

    const handleSave = async () => {
        const values = normalizeFormValues(form.getValues());
        const parsed = assignmentSchema.safeParse(values);
        if (!parsed.success) {
            const issues = Array.from(new Set(parsed.error.issues.map(i => i.message))).join(", ");
            toast.error(issues || "Please fix the highlighted errors before saving.");
            return;
        }

        // Frontend validation for duplicate/missing resources in same form submission
        try {
            const blocks = parsed.data.blocks || [];
            const allocations = [];

            for (let i = 0; i < blocks.length; i++) {
                const b = blocks[i];
                const blockType = b.blockType || "VEHICLE";

                if (blockType === "DETOUR") {
                    const children = b.detourChildren || [];
                    if (children.length === 0) {
                        throw new Error(`Detour Service #${i + 1} must have at least one resource slot.`);
                    }
                    for (let j = 0; j < children.length; j++) {
                        const child = children[j];
                        const childType = child.blockType;
                        if (childType === "VEHICLE") {
                            if (!child.vehicleId) {
                                throw new Error(`Resource selection is required: Detour Service #${i + 1} slot #${j + 1} (Vehicle) has no vehicle selected.`);
                            }
                            allocations.push({
                                type: "VEHICLE",
                                id: child.vehicleId,
                                startDate: b.startDate,
                                endDate: b.endDate,
                                isTimedShift: b.isTimedShift,
                                shiftStartTime: b.shiftStartTime,
                                shiftDurationHours: b.shiftDurationHours,
                                source: `Detour Service #${i + 1} -> Vehicle Slot #${j + 1}`
                            });
                            if (child.withOperator) {
                                if (!child.operatorId) {
                                    throw new Error(`Resource selection is required: Detour Service #${i + 1} slot #${j + 1} (Vehicle with Operator) has no operator selected.`);
                                }
                                allocations.push({
                                    type: "OPERATOR",
                                    id: child.operatorId,
                                    startDate: b.startDate,
                                    endDate: b.endDate,
                                    isTimedShift: b.isTimedShift,
                                    shiftStartTime: b.shiftStartTime,
                                    shiftDurationHours: b.shiftDurationHours,
                                    source: `Detour Service #${i + 1} -> Operator in Vehicle Slot #${j + 1}`
                                });
                            }
                        } else if (childType === "OPERATOR") {
                            if (!child.operatorId) {
                                throw new Error(`Resource selection is required: Detour Service #${i + 1} slot #${j + 1} (Operator) has no operator selected.`);
                            }
                            allocations.push({
                                type: "OPERATOR",
                                id: child.operatorId,
                                startDate: b.startDate,
                                endDate: b.endDate,
                                isTimedShift: b.isTimedShift,
                                shiftStartTime: b.shiftStartTime,
                                shiftDurationHours: b.shiftDurationHours,
                                source: `Detour Service #${i + 1} -> Operator Slot #${j + 1}`
                            });
                        } else if (childType === "MATERIAL" && !child.materialId) {
                            throw new Error(`Resource selection is required: Detour Service #${i + 1} slot #${j + 1} (Material) has no material selected.`);
                        } else if (childType === "LABOUR" && !child.labourTypeId) {
                            throw new Error(`Resource selection is required: Detour Service #${i + 1} slot #${j + 1} (Labour) has no labour type selected.`);
                        }
                    }
                } else if (blockType === "VEHICLE") {
                    if (!b.vehicleId) {
                        throw new Error(`Resource selection is required: Vehicle Block #${i + 1} has no vehicle selected.`);
                    }
                    allocations.push({
                        type: "VEHICLE",
                        id: b.vehicleId,
                        startDate: b.startDate,
                        endDate: b.endDate,
                        isTimedShift: b.isTimedShift,
                        shiftStartTime: b.shiftStartTime,
                        shiftDurationHours: b.shiftDurationHours,
                        source: `Vehicle Block #${i + 1}`
                    });
                    if (b.withOperator) {
                        if (!b.operatorId) {
                            throw new Error(`Resource selection is required: Vehicle Block #${i + 1} (With Operator) has no operator selected.`);
                        }
                        allocations.push({
                            type: "OPERATOR",
                            id: b.operatorId,
                            startDate: b.startDate,
                            endDate: b.endDate,
                            isTimedShift: b.isTimedShift,
                            shiftStartTime: b.shiftStartTime,
                            shiftDurationHours: b.shiftDurationHours,
                            source: `Operator in Vehicle Block #${i + 1}`
                        });
                    }
                } else if (blockType === "OPERATOR") {
                    if (!b.operatorId) {
                        throw new Error(`Resource selection is required: Operator Block #${i + 1} has no operator selected.`);
                    }
                    allocations.push({
                        type: "OPERATOR",
                        id: b.operatorId,
                        startDate: b.startDate,
                        endDate: b.endDate,
                        isTimedShift: b.isTimedShift,
                        shiftStartTime: b.shiftStartTime,
                        shiftDurationHours: b.shiftDurationHours,
                        source: `Operator Block #${i + 1}`
                    });
                } else if (blockType === "MATERIAL" && !b.materialId) {
                    throw new Error(`Resource selection is required: Material Block #${i + 1} has no material selected.`);
                } else if (blockType === "LABOUR" && !b.labourTypeId) {
                    throw new Error(`Resource selection is required: Labour Block #${i + 1} has no labour type selected.`);
                }
            }

            // Check duplicate resources inside this submission
            const parseDateMidnight = (d) => {
                const date = new Date(d);
                return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
            };
            const toDateStr = (d) => {
                const date = parseDateMidnight(d);
                return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
            };
            const eachDateStr = (startDate, endDate) => {
                const dates = [];
                let cur = parseDateMidnight(startDate);
                const end = parseDateMidnight(endDate);
                while (cur <= end) {
                    dates.push(toDateStr(cur));
                    cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
                }
                return dates;
            };
            // Same-day-range pre-check, unchanged from before shift support. When either
            // allocation is a legacy date-only block, a date-range overlap alone is a real
            // conflict — matches the pre-shift-support behavior exactly. When BOTH carry a
            // shift pattern, a shared date range doesn't necessarily mean a real conflict
            // (e.g. a 06:00-14:00 shift and a 14:00-22:00 shift on the same day) — resolve
            // it with a precise per-day interval check instead (mirrors the server-side
            // logic in availability.js).
            const datesOverlap = (allocA, allocB) => {
                const sA = parseDateMidnight(allocA.startDate), eA = parseDateMidnight(allocA.endDate);
                const sB = parseDateMidnight(allocB.startDate), eB = parseDateMidnight(allocB.endDate);
                if (!(sA <= eB && sB <= eA)) return false;

                const aTimed = allocA.isTimedShift && allocA.shiftStartTime && allocA.shiftDurationHours;
                const bTimed = allocB.isTimedShift && allocB.shiftStartTime && allocB.shiftDurationHours;
                if (!aTimed || !bTimed) return true;

                const aDays = eachDateStr(allocA.startDate, allocA.endDate);
                const bDaySet = new Set(eachDateStr(allocB.startDate, allocB.endDate));
                for (const aDay of aDays) {
                    const aOcc = shiftInterval(aDay, allocA.shiftStartTime, allocA.shiftDurationHours);
                    const aDayDate = parseDateMidnight(aDay);
                    for (const offset of [-1, 0, 1]) {
                        const candidate = new Date(aDayDate);
                        candidate.setDate(candidate.getDate() + offset);
                        const candidateStr = toDateStr(candidate);
                        if (!bDaySet.has(candidateStr)) continue;
                        const bOcc = shiftInterval(candidateStr, allocB.shiftStartTime, allocB.shiftDurationHours);
                        if (intervalsOverlap(aOcc.startAt, aOcc.endAt, bOcc.startAt, bOcc.endAt)) return true;
                    }
                }
                return false;
            };

            for (let i = 0; i < allocations.length; i++) {
                for (let j = i + 1; j < allocations.length; j++) {
                    if (allocations[i].type === allocations[j].type && allocations[i].id === allocations[j].id) {
                        if (datesOverlap(allocations[i], allocations[j])) {
                            throw new Error(`Double Booking: Same ${allocations[i].type.toLowerCase()} is assigned to both "${allocations[i].source}" and "${allocations[j].source}" with overlapping dates. Please resolve before saving.`);
                        }
                    }
                }
            }

        } catch (err) {
            toast.error(err.message);
            return;
        }

        await onSubmit(parsed.data);
    };

    return (
        <Form {...form}>
            <form id={formId} onSubmit={e => { e.preventDefault(); handleSave(); }} className="space-y-8 pb-24">
                {/* Assignment Header */}
                <FormCard title="Assignment Details" description="Set customer, project, dates, and billing" icon={Calendar}>
                    <div className="space-y-4">
                        {/* Internal toggle */}
                        <FormField control={form.control} name="isInternal" render={({ field }) => (
                            <FormItem className="flex items-center gap-3 rounded-lg border p-3">
                                <FormControl>
                                    <Switch checked={field.value} onCheckedChange={val => {
                                        field.onChange(val);
                                        if (val) {
                                            form.setValue("customerId", undefined);
                                            form.setValue("projectId", undefined);
                                            form.setValue("quoteId", null);
                                            setProjects([]);
                                        }
                                    }} />
                                </FormControl>
                                <div>
                                    <FormLabel className="text-base">Internal Assignment</FormLabel>
                                    <p className="text-xs text-muted-foreground">No customer required — used for yard work, training, depot moves, etc.</p>
                                </div>
                            </FormItem>
                        )} />

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
                            {!watchIsInternal && (
                                <FormField control={form.control} name="customerId" render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Customer <span className="text-red-500">*</span></FormLabel>
                                        <div className="flex gap-2">
                                            <Select onValueChange={v => field.onChange(parseInt(v))} value={field.value?.toString()}>
                                                <FormControl>
                                                    <SelectTrigger><SelectValue placeholder="Select customer" /></SelectTrigger>
                                                </FormControl>
                                                <SelectContent>
                                                    {customers.map(c => <SelectItem key={c.id} value={c.id.toString()}>{c.companyName}</SelectItem>)}
                                                </SelectContent>
                                            </Select>
                                            {field.value && (
                                                <Button type="button" variant="outline" size="icon" onClick={() => {
                                                    form.setValue("customerId", undefined);
                                                    form.setValue("projectId", undefined);
                                                    setProjects([]);
                                                }}>
                                                    <X className="h-4 w-4" />
                                                </Button>
                                            )}
                                        </div>
                                        {field.value && (
                                            <p className="text-xs text-muted-foreground mt-1.5">
                                                Selected: <CustomerLink customerId={field.value}>
                                                    {customers.find(c => c.id === field.value)?.companyName || "View details"}
                                                </CustomerLink>
                                            </p>
                                        )}
                                        <FormMessage />
                                    </FormItem>
                                )} />
                            )}

                            {!watchIsInternal && (
                                <FormField control={form.control} name="projectId" render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Project <span className="text-red-500">*</span></FormLabel>
                                        <Select onValueChange={v => field.onChange(parseInt(v))} value={field.value?.toString()} disabled={!projects.length}>
                                            <FormControl>
                                                <SelectTrigger><SelectValue placeholder="Select project" /></SelectTrigger>
                                            </FormControl>
                                            <SelectContent>
                                                {projects.map(p => <SelectItem key={p.id} value={p.id.toString()}>{p.name}</SelectItem>)}
                                            </SelectContent>
                                        </Select>
                                        {field.value && (
                                            <p className="text-xs text-muted-foreground mt-1.5">
                                                Selected: <ProjectLink projectId={field.value}>
                                                    {projects.find(p => p.id === field.value)?.name || "View details"}
                                                </ProjectLink>
                                            </p>
                                        )}
                                        <FormMessage />
                                    </FormItem>
                                )} />
                            )}

                            {!watchIsInternal && (
                                <FormField control={form.control} name="quoteId" render={({ field }) => (
                                    <FormItem className="md:col-span-2">
                                        <FormLabel>Quotation <span className="text-xs font-normal text-muted-foreground">(optional)</span></FormLabel>
                                        <Select
                                            onValueChange={v => field.onChange(v === "__none" ? null : parseInt(v))}
                                            value={field.value ? field.value.toString() : "__none"}
                                            disabled={!watchCustomerId || quoteOptionsLoading}
                                        >
                                            <FormControl>
                                                <SelectTrigger>
                                                    <SelectValue placeholder={!watchCustomerId ? "Select a customer first" : "No quotation"} />
                                                </SelectTrigger>
                                            </FormControl>
                                            <SelectContent>
                                                <SelectItem value="__none">No quotation</SelectItem>
                                                {quoteOptions.map(q => (
                                                    <SelectItem key={q.id} value={q.id.toString()}>
                                                        {q.quoteNumber}{q.revision > 1 ? ` (Rev ${q.revision})` : ""}
                                                        {` · ${format(new Date(q.date), "dd MMM yyyy")}`}
                                                        {` · ${q.status}`}
                                                        {q.projectId ? "" : " · All projects"}
                                                        {q.subject ? ` · ${q.subject}` : ""}
                                                        {q.assignmentCount > 0 ? ` · ${q.assignmentCount} assignment${q.assignmentCount === 1 ? "" : "s"}` : ""}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        <p className="text-xs text-muted-foreground mt-1.5">
                                            {watchCustomerId && !quoteOptionsLoading && quoteOptions.length === 0
                                                ? "This customer has no quotations for this project."
                                                : "Link this assignment to the quotation it was booked from."}
                                            {watchQuoteId ? (
                                                <> {" "}<Link href={`/quotes/${watchQuoteId}`} target="_blank" className="text-primary hover:underline">View quotation</Link></>
                                            ) : null}
                                        </p>
                                        <FormMessage />
                                    </FormItem>
                                )} />
                            )}

                            {/* Start + End always side by side */}
                            <div className="md:col-span-2 grid grid-cols-2 gap-4 md:gap-6 items-start">
                                <FormField control={form.control} name="startDate" render={({ field }) => (
                                    <FormItem className="flex flex-col">
                                        <FormLabel>Start Date <span className="text-red-500">*</span></FormLabel>
                                        <FormControl>
                                            <FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="Pick start date" />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )} />

                                <FormField control={form.control} name="endDate" render={({ field }) => (
                                    <FormItem className="flex flex-col">
                                        <FormLabel>End Date <span className="text-red-500">*</span></FormLabel>
                                        <FormControl>
                                            <FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="Pick end date" minDate={watchStartDate} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )} />
                            </div>

                            <FormField control={form.control} name="billingCycle" render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Billing Cycle</FormLabel>
                                    <Select onValueChange={field.onChange} value={field.value}>
                                        <FormControl>
                                            <SelectTrigger><SelectValue /></SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            <SelectItem value="HOURLY">Hourly</SelectItem>
                                            <SelectItem value="DAILY">Daily</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <FormMessage />
                                </FormItem>
                            )} />

                            <FormField control={form.control} name="status" render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Status</FormLabel>
                                    <Select onValueChange={field.onChange} value={field.value}>
                                        <FormControl>
                                            <SelectTrigger><SelectValue /></SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            <SelectItem value="DRAFT">Draft</SelectItem>
                                            <SelectItem value="ACTIVE">Active</SelectItem>
                                            {initialData && <SelectItem value="COMPLETED">Completed</SelectItem>}
                                        </SelectContent>
                                    </Select>
                                    <FormMessage />
                                </FormItem>
                            )} />
                        </div>
                    </div>
                </FormCard>

                {/* Deployment Blocks */}
                <FormCard title="Deployment Blocks" description="Add vehicles, operators, materials, labour, or detour services" icon={Truck}>
                    <div className="space-y-4">
                        {blockFields.map((field, blockIndex) => (
                            <div key={field._key} ref={el => { blockRefs.current[blockIndex] = el; }}>
                                <BlockSection
                                    blockIndex={blockIndex}
                                    form={form}
                                    vehicles={vehicles}
                                    operators={operators}
                                    materials={materials}
                                    labours={labours}
                                    labourSettings={labourSettings}
                                    detourTemplates={detourTemplates}
                                    workTypes={workTypes}
                                    masterDataLoaded={masterDataLoaded}
                                    detourTemplatesLoading={detourTemplatesLoading}
                                    watchStartDate={watchStartDate}
                                    watchEndDate={watchEndDate}
                                    watchBillingCycle={watchBillingCycle}
                                    conflict={conflicts[blockIndex]}
                                    onCheckAvailability={() => checkAvailability(blockIndex)}
                                    onRemove={() => removeBlock(blockIndex)}
                                    settings={settings}
                                    canSplit={canSplit}
                                    excludeAssignmentId={initialData?.id}
                                />
                            </div>
                        ))}

                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button type="button" variant="outline">
                                    <Plus className="mr-2 h-4 w-4" /> Add Block <ChevronDown className="ml-2 h-4 w-4" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
                                {Object.entries(BLOCK_TYPE_META).map(([type, meta]) => {
                                    const Icon = meta.icon;
                                    return (
                                        <DropdownMenuItem key={type} onClick={() => appendBlock(defaultBlockForType(type, settings, watchStartDate))}>
                                            <Icon className="mr-2 h-4 w-4" /> {meta.label}
                                        </DropdownMenuItem>
                                    );
                                })}
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                </FormCard>

                {/* Attachments */}
                <FormCard title="Assignment Attachments" description="Upload documents related to this assignment" icon={Paperclip}>
                    <div className="space-y-4">
                        {attachmentFields.map((field, index) => (
                            <AttachmentRow key={field._key} index={index} fieldId={field._key} form={form} fieldPrefix="attachments" onRemove={() => removeAttachment(index)} onFileUpload={handleFileUpload} uploading={uploading} />
                        ))}
                        <Button type="button" variant="outline" onClick={() => appendAttachment({ name: "", url: "", remarks: "" })}>
                            <Plus className="mr-2 h-4 w-4" /> Add Attachment
                        </Button>
                    </div>
                </FormCard>

                <StickyFooter formId={formId} onSave={handleSave} isSaving={isSaving} cancelLink="/assignments" saveLabel={initialData ? "Update Assignment" : "Create Assignment"} />
            </form>
        </Form>
    );
}

// Soft "Busy" hint shown in vehicle/operator dropdowns before a resource is even
// selected — scoped to whatever [start, end] window is passed in. Called per-block
// (with that block's own dates) rather than once per assignment, since an
// assignment's own overall date span is typically wider than any one block's
// actual dates (multi-block assignments stagger sub-periods under one envelope),
// which previously produced false "Busy" flags for resources that were only busy
// on days outside the block actually being edited.
function useBusyResources(blockStart, blockEnd, excludeAssignmentId) {
    const [busyVehicleIds, setBusyVehicleIds] = useState(new Set());
    const [busyOperatorIds, setBusyOperatorIds] = useState(new Set());
    const [busyLabourIds, setBusyLabourIds] = useState(new Set());

    useEffect(() => {
        if (!blockStart || !blockEnd) return;
        let cancelled = false;
        const fetchBusy = async () => {
            try {
                const params = new URLSearchParams({
                    startDate: new Date(blockStart).toISOString(),
                    endDate: new Date(blockEnd).toISOString(),
                });
                if (excludeAssignmentId) params.set("excludeAssignmentId", excludeAssignmentId);
                const res = await fetch(`/api/assignments/available-resources?${params}`);
                if (res.ok && !cancelled) {
                    const data = await res.json();
                    setBusyVehicleIds(new Set(data.busyVehicleIds || []));
                    setBusyOperatorIds(new Set(data.busyOperatorIds || []));
                    setBusyLabourIds(new Set(data.busyLabourIds || []));
                }
            } catch {
                // non-critical, ignore
            }
        };
        fetchBusy();
        return () => { cancelled = true; };
    }, [blockStart, blockEnd, excludeAssignmentId]);

    return { busyVehicleIds, busyOperatorIds, busyLabourIds };
}

// ─── Block dispatcher ─────────────────────────────────────────────────────────

function BlockSection({ blockIndex, form, ...props }) {
    const blockType = form.watch(`blocks.${blockIndex}.blockType`);
    const meta = BLOCK_TYPE_META[blockType] || BLOCK_TYPE_META.VEHICLE;
    const Icon = meta.icon;

    return (
        <div className="border rounded-lg overflow-hidden">
            <div className={`flex items-center justify-between px-4 py-3 bg-muted/40 border-b border-border`}>
                <div className="flex items-center gap-2">
                    <Icon className="h-4 w-4 text-muted-foreground" />
                    <span className="font-medium text-sm">{meta.label} #{blockIndex + 1}</span>
                    <Badge variant="outline" className="text-xs">{blockType}</Badge>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={props.onRemove}>
                    <Trash2 className="h-4 w-4" />
                </Button>
            </div>

            <div className="p-4">
                {blockType === "VEHICLE" && <VehicleBlockFields blockIndex={blockIndex} form={form} {...props} />}
                {blockType === "OPERATOR" && <OperatorBlockFields blockIndex={blockIndex} form={form} {...props} />}
                {blockType === "MATERIAL" && <MaterialBlockFields blockIndex={blockIndex} form={form} {...props} />}
                {blockType === "LABOUR" && <LabourBlockFields blockIndex={blockIndex} form={form} {...props} />}
                {blockType === "DETOUR" && <DetourBlockFields blockIndex={blockIndex} form={form} {...props} />}
            </div>
        </div>
    );
}

// ─── VEHICLE block fields ────────────────────────────────────────────────────

function VehicleBlockFields({ blockIndex, form, vehicles, operators, workTypes, watchStartDate: propStart, watchEndDate: propEnd, watchBillingCycle, conflict, onCheckAvailability, settings, canSplit, excludeAssignmentId }) {
    const watchStart = form.watch("startDate") || propStart;
    const watchEnd = form.watch("endDate") || propEnd;
    const withOperator = form.watch(`blocks.${blockIndex}.withOperator`);
    const enableAuto = form.watch(`blocks.${blockIndex}.enableAutoTimeLogs`);
    const hasTimeLogs = form.watch(`blocks.${blockIndex}.hasTimeLogs`);
    const blockStart = form.watch(`blocks.${blockIndex}.startDate`);
    const blockEnd = form.watch(`blocks.${blockIndex}.endDate`);
    const { busyVehicleIds, busyOperatorIds } = useBusyResources(blockStart, blockEnd, excludeAssignmentId);

    useEffect(() => {
        constrainBlockDates(form, blockIndex, watchStart, watchEnd, blockStart, blockEnd);
    }, [watchStart, watchEnd, blockStart, blockEnd, blockIndex, form]);

    return (
        <div className="space-y-4">
            {canSplit && hasTimeLogs && <TimeLogsWarning />}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <BlockDateFields blockIndex={blockIndex} form={form} watchStart={watchStart} watchEnd={watchEnd} onCheckAvailability={onCheckAvailability} />
                <ShiftFields blockIndex={blockIndex} form={form} />

                <FormField control={form.control} name={`blocks.${blockIndex}.vehicleId`} render={({ field }) => (
                    <FormItem>
                        <FormLabel>Vehicle <span className="text-red-500">*</span></FormLabel>
                        <Select disabled={canSplit && hasTimeLogs} onValueChange={v => { field.onChange(parseInt(v)); onCheckAvailability(); }} value={field.value?.toString()}>
                            <FormControl><SelectTrigger><SelectValue placeholder="Select vehicle" /></SelectTrigger></FormControl>
                            <SelectContent>{vehicles.map(v => {
                                    const busy = busyVehicleIds?.has(v.id);
                                    return <SelectItem key={v.id} value={v.id.toString()} className={busy ? "text-orange-600 dark:text-orange-400" : ""}>{busy ? "⚠ " : ""}{v.vehicleCode} ({v.regNo || "No Reg"}) — {v.model?.name ?? ""}{busy ? " (Busy)" : ""}</SelectItem>;
                                })}</SelectContent>
                        </Select>
                        {field.value && (() => {
                            const selectedVehicle = vehicles.find(v => v.id === field.value);
                            return selectedVehicle ? (
                                <p className="text-xs text-muted-foreground mt-1.5">
                                    Selected: <VehicleLink vehicleId={selectedVehicle.id}>{selectedVehicle.vehicleCode} ({selectedVehicle.regNo || "No Reg"})</VehicleLink>
                                </p>
                            ) : null;
                        })()}
                        <FormMessage />
                    </FormItem>
                )} />

                <FormField control={form.control} name={`blocks.${blockIndex}.withOperator`} render={({ field }) => (
                    <FormItem className="flex items-start space-x-3 space-y-0 pt-8">
                        <FormControl><Checkbox checked={field.value} onCheckedChange={checked => {
                            field.onChange(checked);
                            if (!checked) {
                                form.setValue(`blocks.${blockIndex}.operatorId`, null);
                                form.setValue(`blocks.${blockIndex}.workType`, null);
                            }
                        }} /></FormControl>
                        <FormLabel>With Operator</FormLabel>
                    </FormItem>
                )} />

                {!!withOperator && (
                    <FormField control={form.control} name={`blocks.${blockIndex}.operatorId`} render={({ field }) => (
                        <FormItem>
                            <FormLabel>Operator <span className="text-red-500">*</span></FormLabel>
                            <Select disabled={canSplit && hasTimeLogs} onValueChange={v => { field.onChange(parseInt(v)); onCheckAvailability(); }} value={field.value?.toString()}>
                                <FormControl><SelectTrigger><SelectValue placeholder="Select operator" /></SelectTrigger></FormControl>
                                <SelectContent>{operators.map(o => {
                                        const busy = busyOperatorIds?.has(o.id);
                                        return <SelectItem key={o.id} value={o.id.toString()} className={busy ? "text-orange-600 dark:text-orange-400" : ""}>{busy ? "⚠ " : ""}{o.name} ({o.operatorCode}){busy ? " (Busy)" : ""}</SelectItem>;
                                    })}</SelectContent>
                            </Select>
                            {field.value && (() => {
                                const selectedOperator = operators.find(o => o.id === field.value);
                                return selectedOperator ? (
                                    <p className="text-xs text-muted-foreground mt-1.5">
                                        Selected: <OperatorLink operatorId={selectedOperator.id}>{selectedOperator.name} ({selectedOperator.operatorCode})</OperatorLink>
                                    </p>
                                ) : null;
                            })()}
                            <FormMessage />
                        </FormItem>
                    )} />
                )}

                {!!withOperator && workTypes.length > 0 && (
                    <FormField control={form.control} name={`blocks.${blockIndex}.workType`} render={({ field }) => (
                        <FormItem>
                            <FormLabel>Work Type</FormLabel>
                            <Select onValueChange={field.onChange} value={field.value ?? ""}>
                                <FormControl><SelectTrigger><SelectValue placeholder="Select work type" /></SelectTrigger></FormControl>
                                <SelectContent>
                                    {workTypes.map(wt => <SelectItem key={wt.id} value={wt.name}>{wt.name}</SelectItem>)}
                                </SelectContent>
                            </Select>
                            <FormMessage />
                        </FormItem>
                    )} />
                )}

                <BillingCycleField blockIndex={blockIndex} form={form} watchBillingCycle={watchBillingCycle} />
                <AutoLogsField blockIndex={blockIndex} form={form} />
                {enableAuto && <OvertimeField blockIndex={blockIndex} form={form} />}
                {enableAuto && <WeekendsField blockIndex={blockIndex} form={form} settings={settings} />}
            </div>

            {conflict && (conflict.vehicleAvailable === false || conflict.operatorAvailable === false) && <ConflictWarning conflict={conflict} />}
        </div>
    );
}

// ─── OPERATOR block fields ────────────────────────────────────────────────────

function OperatorBlockFields({ blockIndex, form, operators, workTypes, watchStartDate: propStart, watchEndDate: propEnd, watchBillingCycle, conflict, onCheckAvailability, settings, excludeAssignmentId }) {
    const watchStart = form.watch("startDate") || propStart;
    const watchEnd = form.watch("endDate") || propEnd;
    const enableAuto = form.watch(`blocks.${blockIndex}.enableAutoTimeLogs`);
    const blockStart = form.watch(`blocks.${blockIndex}.startDate`);
    const blockEnd = form.watch(`blocks.${blockIndex}.endDate`);
    const { busyOperatorIds } = useBusyResources(blockStart, blockEnd, excludeAssignmentId);

    useEffect(() => {
        constrainBlockDates(form, blockIndex, watchStart, watchEnd, blockStart, blockEnd);
    }, [watchStart, watchEnd, blockStart, blockEnd, blockIndex, form]);

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <BlockDateFields blockIndex={blockIndex} form={form} watchStart={watchStart} watchEnd={watchEnd} onCheckAvailability={onCheckAvailability} />
                <ShiftFields blockIndex={blockIndex} form={form} />

                <FormField control={form.control} name={`blocks.${blockIndex}.operatorId`} render={({ field }) => (
                    <FormItem>
                        <FormLabel>Operator <span className="text-red-500">*</span></FormLabel>
                        <Select onValueChange={v => { field.onChange(parseInt(v)); onCheckAvailability(); }} value={field.value?.toString()}>
                            <FormControl><SelectTrigger><SelectValue placeholder="Select operator" /></SelectTrigger></FormControl>
                            <SelectContent>{operators.map(o => {
                                    const busy = busyOperatorIds?.has(o.id);
                                    return <SelectItem key={o.id} value={o.id.toString()} className={busy ? "text-orange-600 dark:text-orange-400" : ""}>{busy ? "⚠ " : ""}{o.name} ({o.operatorCode}){busy ? " (Busy)" : ""}</SelectItem>;
                                })}</SelectContent>
                        </Select>
                        {field.value && (() => {
                            const selectedOperator = operators.find(o => o.id === field.value);
                            return selectedOperator ? (
                                <p className="text-xs text-muted-foreground mt-1.5">
                                    Selected: <OperatorLink operatorId={selectedOperator.id}>{selectedOperator.name} ({selectedOperator.operatorCode})</OperatorLink>
                                </p>
                            ) : null;
                        })()}
                        <FormMessage />
                    </FormItem>
                )} />

                {workTypes.length > 0 && (
                    <FormField control={form.control} name={`blocks.${blockIndex}.workType`} render={({ field }) => (
                        <FormItem>
                            <FormLabel>Work Type</FormLabel>
                            <Select onValueChange={field.onChange} value={field.value ?? ""}>
                                <FormControl><SelectTrigger><SelectValue placeholder="Select work type" /></SelectTrigger></FormControl>
                                <SelectContent>
                                    {workTypes.map(wt => <SelectItem key={wt.id} value={wt.name}>{wt.name}</SelectItem>)}
                                </SelectContent>
                            </Select>
                            <FormMessage />
                        </FormItem>
                    )} />
                )}

                <BillingCycleField blockIndex={blockIndex} form={form} watchBillingCycle={watchBillingCycle} />
                <AutoLogsField blockIndex={blockIndex} form={form} />
                {enableAuto && <OvertimeField blockIndex={blockIndex} form={form} />}
                {enableAuto && <WeekendsField blockIndex={blockIndex} form={form} settings={settings} />}
            </div>
            {conflict && conflict.operatorAvailable === false && <ConflictWarning conflict={conflict} />}
        </div>
    );
}

// ─── MATERIAL block fields ────────────────────────────────────────────────────

function MaterialBlockFields({ blockIndex, form, materials, watchStartDate: propStart, watchEndDate: propEnd, masterDataLoaded }) {
    const watchStart = form.watch("startDate") || propStart;
    const watchEnd = form.watch("endDate") || propEnd;
    const blockStart = form.watch(`blocks.${blockIndex}.startDate`);
    const blockEnd = form.watch(`blocks.${blockIndex}.endDate`);
    const materialId = form.watch(`blocks.${blockIndex}.materialId`);

    const selectedMaterial = materials.find(m => m.id === materialId);

    if (masterDataLoaded && materials.length === 0) {
        return (
            <MasterConfigNotice
                message="No materials have been added yet. Please add one in the Materials module before creating a material block."
                href="/materials"
                actionLabel="Go to Materials"
            />
        );
    }

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField control={form.control} name={`blocks.${blockIndex}.materialId`} render={({ field }) => (
                    <FormItem>
                        <FormLabel>Material <span className="text-red-500">*</span></FormLabel>
                        <Select onValueChange={v => field.onChange(parseInt(v))} value={field.value?.toString()}>
                            <FormControl><SelectTrigger><SelectValue placeholder="Select material" /></SelectTrigger></FormControl>
                            <SelectContent>
                                {materials.map(m => (
                                    <SelectItem key={m.id} value={m.id.toString()}>
                                        {m.name} (avail: {m.availableQty ?? "?"})
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {selectedMaterial && (
                            <p className="text-xs text-muted-foreground mt-1.5">
                                Selected: <MaterialLink materialId={selectedMaterial.id}>{selectedMaterial.name}</MaterialLink>
                            </p>
                        )}
                        <FormMessage />
                    </FormItem>
                )} />

                <FormField control={form.control} name={`blocks.${blockIndex}.quantity`} render={({ field }) => (
                    <FormItem>
                        <FormLabel>Quantity <span className="text-red-500">*</span></FormLabel>
                        <FormControl>
                            <Input type="number" min="1" step="1" placeholder="0" {...field} onChange={e => field.onChange(parseFloat(e.target.value) || 0)} />
                        </FormControl>
                        {selectedMaterial && (
                            <FormDescription>Total: {selectedMaterial.totalQuantity} | Available: {selectedMaterial.availableQty}</FormDescription>
                        )}
                        <FormMessage />
                    </FormItem>
                )} />

                <div className="md:col-span-2 grid grid-cols-2 gap-4 items-start">
                    <FormField control={form.control} name={`blocks.${blockIndex}.startDate`} render={({ field }) => (
                        <FormItem className="flex flex-col">
                            <FormLabel>Start Date <span className="text-red-500">*</span></FormLabel>
                            <FormControl><FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="Start date" minDate={watchStart} maxDate={watchEnd} /></FormControl>
                            <FormMessage />
                        </FormItem>
                    )} />

                    <FormField control={form.control} name={`blocks.${blockIndex}.endDate`} render={({ field }) => (
                        <FormItem className="flex flex-col">
                            <FormLabel>End Date <span className="text-red-500">*</span></FormLabel>
                            <FormControl><FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="End date" minDate={blockStart || watchStart} maxDate={watchEnd} /></FormControl>
                            <FormMessage />
                        </FormItem>
                    )} />
                </div>
            </div>
            <p className="text-xs text-muted-foreground">Material time logs are auto-generated (quantity-based, no hours tracking).</p>
        </div>
    );
}

// ─── LABOUR block fields ────────────────────────────────────────────────────

function LabourBlockFields({ blockIndex, form, labours, labourSettings, watchStartDate: propStart, watchEndDate: propEnd, masterDataLoaded, conflict, onCheckAvailability, settings, excludeAssignmentId }) {
    const watchStart = form.watch("startDate") || propStart;
    const watchEnd = form.watch("endDate") || propEnd;
    const blockStart = form.watch(`blocks.${blockIndex}.startDate`);
    const blockEnd = form.watch(`blocks.${blockIndex}.endDate`);
    const labourTypeId = form.watch(`blocks.${blockIndex}.labourTypeId`);
    const enableAuto = form.watch(`blocks.${blockIndex}.enableAutoTimeLogs`);
    const { busyLabourIds } = useBusyResources(blockStart, blockEnd, excludeAssignmentId);

    useEffect(() => {
        constrainBlockDates(form, blockIndex, watchStart, watchEnd, blockStart, blockEnd);
    }, [watchStart, watchEnd, blockStart, blockEnd, blockIndex, form]);

    const selectedLabour = labours.find(l => l.id === labourTypeId);
    // Existing blocks follow their labour ROW's mode; only a brand-new block uses the global mode.
    const mode = selectedLabour?.labourMode ?? labourSettings?.labourMode ?? "QUANTITY";
    const isPerson = mode === "PERSON";
    const options = labours.filter(l => (l.labourMode ?? "QUANTITY") === mode && (!l.inactive || l.id === labourTypeId));

    if (masterDataLoaded && options.length === 0) {
        return (
            <MasterConfigNotice
                message={isPerson
                    ? "No active labourers have been added yet. Please add one in the Labours module before creating a labour block."
                    : "Labour Types have not been configured yet. Please add one in the Labours module before creating a labour block."}
                href="/labours"
                actionLabel="Go to Labours"
            />
        );
    }

    if (isPerson) {
        return (
            <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <BlockDateFields blockIndex={blockIndex} form={form} watchStart={watchStart} watchEnd={watchEnd} onCheckAvailability={onCheckAvailability} />
                    <ShiftFields blockIndex={blockIndex} form={form} />

                    <FormField control={form.control} name={`blocks.${blockIndex}.labourTypeId`} render={({ field }) => (
                        <FormItem>
                            <FormLabel>Labourer <span className="text-red-500">*</span></FormLabel>
                            <Select onValueChange={v => {
                                field.onChange(parseInt(v));
                                form.setValue(`blocks.${blockIndex}.quantity`, 1);
                                form.setValue(`blocks.${blockIndex}.labourMode`, "PERSON");
                                onCheckAvailability?.();
                            }} value={field.value?.toString()}>
                                <FormControl><SelectTrigger><SelectValue placeholder="Select labourer" /></SelectTrigger></FormControl>
                                <SelectContent>{options.map(l => {
                                    const busy = busyLabourIds?.has(l.id);
                                    return <SelectItem key={l.id} value={l.id.toString()} className={busy ? "text-orange-600 dark:text-orange-400" : ""}>{busy ? "⚠ " : ""}{l.labourType} ({l.labourCode}){busy ? " (Busy)" : ""}</SelectItem>;
                                })}</SelectContent>
                            </Select>
                            {selectedLabour && (
                                <p className="text-xs text-muted-foreground mt-1.5">
                                    Selected: <LabourLink labourId={selectedLabour.id}>{selectedLabour.labourType} ({selectedLabour.labourCode})</LabourLink>
                                </p>
                            )}
                            <FormMessage />
                        </FormItem>
                    )} />

                    <AutoLogsField blockIndex={blockIndex} form={form} />
                    {enableAuto && labourSettings?.labourOtEnabled !== false && <OvertimeField blockIndex={blockIndex} form={form} />}
                    {enableAuto && <WeekendsField blockIndex={blockIndex} form={form} settings={settings} />}
                </div>
                {conflict && conflict.labourPerson && conflict.labourAvailable === false && <ConflictWarning conflict={conflict} />}
            </div>
        );
    }

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField control={form.control} name={`blocks.${blockIndex}.labourTypeId`} render={({ field }) => (
                    <FormItem>
                        <FormLabel>Labour Type <span className="text-red-500">*</span></FormLabel>
                        <Select onValueChange={v => { field.onChange(parseInt(v)); form.setValue(`blocks.${blockIndex}.labourMode`, "QUANTITY"); }} value={field.value?.toString()}>
                            <FormControl><SelectTrigger><SelectValue placeholder="Select labour type" /></SelectTrigger></FormControl>
                            <SelectContent>
                                {options.map(l => (
                                    <SelectItem key={l.id} value={l.id.toString()}>
                                        {l.labourType} (avail: {l.availableQty ?? "?"})
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {selectedLabour && (
                            <p className="text-xs text-muted-foreground mt-1.5">
                                Selected: <LabourLink labourId={selectedLabour.id}>{selectedLabour.labourType}</LabourLink>
                            </p>
                        )}
                        <FormMessage />
                    </FormItem>
                )} />

                <FormField control={form.control} name={`blocks.${blockIndex}.quantity`} render={({ field }) => (
                    <FormItem>
                        <FormLabel>Quantity <span className="text-red-500">*</span></FormLabel>
                        <FormControl>
                            <Input type="number" min="1" step="1" placeholder="0" {...field} onChange={e => field.onChange(parseFloat(e.target.value) || 0)} />
                        </FormControl>
                        {selectedLabour && (
                            <FormDescription>Total: {selectedLabour.totalQuantity} | Available: {selectedLabour.availableQty}</FormDescription>
                        )}
                        <FormMessage />
                    </FormItem>
                )} />

                <div className="md:col-span-2 grid grid-cols-2 gap-4 items-start">
                    <FormField control={form.control} name={`blocks.${blockIndex}.startDate`} render={({ field }) => (
                        <FormItem className="flex flex-col">
                            <FormLabel>Start Date <span className="text-red-500">*</span></FormLabel>
                            <FormControl><FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="Start date" minDate={watchStart} maxDate={watchEnd} /></FormControl>
                            <FormMessage />
                        </FormItem>
                    )} />

                    <FormField control={form.control} name={`blocks.${blockIndex}.endDate`} render={({ field }) => (
                        <FormItem className="flex flex-col">
                            <FormLabel>End Date <span className="text-red-500">*</span></FormLabel>
                            <FormControl><FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="End date" minDate={blockStart || watchStart} maxDate={watchEnd} /></FormControl>
                            <FormMessage />
                        </FormItem>
                    )} />
                </div>
            </div>
            <p className="text-xs text-muted-foreground">Labour time logs are auto-generated (quantity-based, no hours tracking).</p>
        </div>
    );
}

// ─── DETOUR block fields ─────────────────────────────────────────────────────

function DetourBlockFields({ blockIndex, form, detourTemplates, vehicles, operators, materials, labours, labourSettings, workTypes, watchStartDate: propStart, watchEndDate: propEnd, watchBillingCycle, settings, excludeAssignmentId, detourTemplatesLoading }) {
    const watchStart = form.watch("startDate") || propStart;
    const watchEnd = form.watch("endDate") || propEnd;
    const templateId = form.watch(`blocks.${blockIndex}.detourTemplateId`);
    const bundleBilling = form.watch(`blocks.${blockIndex}.bundleBilling`);
    const enableAuto = form.watch(`blocks.${blockIndex}.enableAutoTimeLogs`);
    const withOperator = form.watch(`blocks.${blockIndex}.withOperator`);
    const blockStart = form.watch(`blocks.${blockIndex}.startDate`);
    const blockEnd = form.watch(`blocks.${blockIndex}.endDate`);
    const { busyVehicleIds, busyOperatorIds, busyLabourIds } = useBusyResources(blockStart, blockEnd, excludeAssignmentId);
    const isFirstRun = useRef(true);

    const selectedTemplate = detourTemplates.find(t => t.id === templateId) || null;
    const isBundleCostEnabled = !!selectedTemplate?.bundleCostEnabled;
    const hasVehicleAndOperator = !!(selectedTemplate && (selectedTemplate.vehicleCount ?? 0) > 0 && (selectedTemplate.operatorCount ?? 0) > 0);

    const { fields: childFields, append: appendChild, remove: removeChild, replace: replaceChildren } = useFieldArray({
        control: form.control,
        name: `blocks.${blockIndex}.detourChildren`,
        keyName: "_key",
    });

    // Auto-populate children when template is selected
    useEffect(() => {
        if (!templateId) return;
        const template = detourTemplates.find(t => t.id === templateId);
        if (!template) return;

        // If this is the initial render and children already exist (Edit Mode), don't overwrite them
        if (isFirstRun.current) {
            isFirstRun.current = false;
            const currentChildren = form.getValues(`blocks.${blockIndex}.detourChildren`);
            if (currentChildren && currentChildren.length > 0) {
                return;
            }
        }

        const hasVOPair = (template.vehicleCount ?? 0) > 0 && (template.operatorCount ?? 0) > 0;
        if (!hasVOPair) {
            form.setValue(`blocks.${blockIndex}.withOperator`, false);
        }

        const newChildren = [];
        const vCount = template.vehicleCount ?? 0;
        const oCount = template.operatorCount ?? 0;

        if (withOperator) {
            const combinedCount = Math.min(vCount, oCount);
            const dryVehicleCount = vCount - combinedCount;
            const standaloneOpCount = oCount - combinedCount;

            // Combined vehicle + operator slots
            for (let i = 0; i < combinedCount; i++) {
                newChildren.push({ blockType: "VEHICLE", withOperator: true, enableAutoTimeLogs: true, plannedOvertimeHours: 0, includeWeekendsForAutoLogs: Boolean(settings?.includeWeekendsForAutoLogs ?? false) });
            }
            // Remaining dry vehicles
            for (let i = 0; i < dryVehicleCount; i++) {
                newChildren.push({ blockType: "VEHICLE", withOperator: false, enableAutoTimeLogs: true, plannedOvertimeHours: 0, includeWeekendsForAutoLogs: Boolean(settings?.includeWeekendsForAutoLogs ?? false) });
            }
            // Remaining standalone operators
            for (let i = 0; i < standaloneOpCount; i++) {
                newChildren.push({ blockType: "OPERATOR", enableAutoTimeLogs: true, plannedOvertimeHours: 0, includeWeekendsForAutoLogs: Boolean(settings?.includeWeekendsForAutoLogs ?? false) });
            }
        } else {
            // Add vehicle slots (count from template)
            for (let i = 0; i < vCount; i++) {
                newChildren.push({ blockType: "VEHICLE", withOperator: false, enableAutoTimeLogs: true, plannedOvertimeHours: 0, includeWeekendsForAutoLogs: Boolean(settings?.includeWeekendsForAutoLogs ?? false) });
            }
            // Add operator slots (count from template)
            for (let i = 0; i < oCount; i++) {
                newChildren.push({ blockType: "OPERATOR", enableAutoTimeLogs: true, plannedOvertimeHours: 0, includeWeekendsForAutoLogs: Boolean(settings?.includeWeekendsForAutoLogs ?? false) });
            }
        }

        // Auto-fill material requirements
        for (const req of template.requirements?.filter(r => r.resourceType === "MATERIAL") ?? []) {
            newChildren.push({ blockType: "MATERIAL", materialId: req.resourceId, quantity: req.quantity, enableAutoTimeLogs: true });
        }
        if (labourSettings?.labourMode === "PERSON") {
            // Person mode: the template's labour COUNT becomes empty person slots to fill in.
            // Stored quantity-mode LABOUR requirement rows are intentionally not expanded.
            for (let i = 0; i < (template.labourCount ?? 0); i++) {
                newChildren.push({ blockType: "LABOUR", labourMode: "PERSON", quantity: 1, enableAutoTimeLogs: true, plannedOvertimeHours: 0, includeWeekendsForAutoLogs: Boolean(settings?.includeWeekendsForAutoLogs ?? false) });
            }
        } else {
            // Auto-fill labour requirements
            for (const req of template.requirements?.filter(r => r.resourceType === "LABOUR") ?? []) {
                newChildren.push({ blockType: "LABOUR", labourTypeId: req.resourceId, quantity: req.quantity, enableAutoTimeLogs: true });
            }
        }

        // Set bundle billing and price from template defaults
        form.setValue(`blocks.${blockIndex}.bundleBilling`, !!template.bundleCostEnabled);
        form.setValue(`blocks.${blockIndex}.bundlePrice`, template.bundleCostEnabled ? (template.bundleCostPerDay ?? null) : null);
        replaceChildren(newChildren);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [templateId, withOperator]);

    if (!detourTemplatesLoading && detourTemplates.length === 0) {
        return (
            <MasterConfigNotice
                message="No detour service templates have been added yet. Please add one in Detour Services before creating a detour block."
                href="/detour-services"
                actionLabel="Go to Detour Services"
            />
        );
    }

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField control={form.control} name={`blocks.${blockIndex}.detourTemplateId`} render={({ field }) => (
                    <FormItem className="col-span-2">
                        <FormLabel>Detour Template <span className="text-red-500">*</span></FormLabel>
                        <Select onValueChange={v => field.onChange(parseInt(v))} value={field.value?.toString()}>
                            <FormControl><SelectTrigger><SelectValue placeholder="Select template" /></SelectTrigger></FormControl>
                            <SelectContent>
                                {detourTemplates.map(t => <SelectItem key={t.id} value={t.id.toString()}>{t.templateCode} — {t.name}</SelectItem>)}
                            </SelectContent>
                        </Select>
                        {selectedTemplate && (
                            <p className="text-xs text-muted-foreground mt-1.5">
                                Selected: <DetourTemplateLink templateId={selectedTemplate.id}>{selectedTemplate.templateCode} — {selectedTemplate.name}</DetourTemplateLink>
                            </p>
                        )}
                        <FormMessage />
                    </FormItem>
                )} />

                <div className="md:col-span-2 grid grid-cols-2 gap-4 items-start">
                    <FormField control={form.control} name={`blocks.${blockIndex}.startDate`} render={({ field }) => (
                        <FormItem className="flex flex-col">
                            <FormLabel>Start Date <span className="text-red-500">*</span></FormLabel>
                            <FormControl><FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="Start date" minDate={watchStart} maxDate={watchEnd} /></FormControl>
                            <FormMessage />
                        </FormItem>
                    )} />

                    <FormField control={form.control} name={`blocks.${blockIndex}.endDate`} render={({ field }) => (
                        <FormItem className="flex flex-col">
                            <FormLabel>End Date <span className="text-red-500">*</span></FormLabel>
                            <FormControl><FormattedDatePicker value={field.value} onChange={field.onChange} placeholder="End date" minDate={form.watch(`blocks.${blockIndex}.startDate`) || watchStart} maxDate={watchEnd} /></FormControl>
                            <FormMessage />
                        </FormItem>
                    )} />
                </div>

                <ShiftFields blockIndex={blockIndex} form={form} />
                <BillingCycleField blockIndex={blockIndex} form={form} watchBillingCycle={watchBillingCycle} />

                {isBundleCostEnabled && (
                    <div className="col-span-2 flex items-center gap-4">
                        <FormField control={form.control} name={`blocks.${blockIndex}.bundleBilling`} render={({ field }) => (
                            <FormItem className="flex items-center space-x-2 space-y-0 shrink-0">
                                <FormControl>
                                    <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                                </FormControl>
                                <FormLabel className="text-sm font-medium">Bundle Billing</FormLabel>
                            </FormItem>
                        )} />
                        {bundleBilling && (
                            <FormField control={form.control} name={`blocks.${blockIndex}.bundlePrice`} render={({ field }) => (
                                <FormItem className="w-40">
                                    <FormLabel className="text-xs text-muted-foreground">Bundle Price (AED/day)</FormLabel>
                                    <FormControl>
                                        <Input type="number" step="0.01" min="0"
                                            placeholder="0.00"
                                            value={field.value ?? ""}
                                            onChange={e => field.onChange(e.target.value === "" ? null : parseFloat(e.target.value))}
                                        />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )} />
                        )}
                    </div>
                )}

                {hasVehicleAndOperator && (
                    <FormField control={form.control} name={`blocks.${blockIndex}.withOperator`} render={({ field }) => (
                        <FormItem className="col-span-2 flex items-center space-x-3 space-y-0">
                            <FormControl>
                                <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                            </FormControl>
                            <div>
                                <FormLabel>Vehicle with Operator</FormLabel>
                                <FormDescription className="text-xs">Combine vehicle and operator slots into one DTL line</FormDescription>
                            </div>
                        </FormItem>
                    )} />
                )}

                <AutoLogsField blockIndex={blockIndex} form={form} />
                {enableAuto && <OvertimeField blockIndex={blockIndex} form={form} />}
                {enableAuto && <WeekendsField blockIndex={blockIndex} form={form} settings={settings} />}
            </div>

            {/* Detour child slots */}
            {childFields.length > 0 && (
                <div className="space-y-2 border rounded-lg p-3 bg-orange-50/30 dark:bg-orange-900/10">
                    <h5 className="text-sm font-medium text-orange-800 dark:text-orange-300">Resource Slots</h5>
                    {childFields.map((child, childIndex) => (
                        <DetourChildSlot
                            key={child._key}
                            blockIndex={blockIndex}
                            childIndex={childIndex}
                            form={form}
                            vehicles={vehicles}
                            operators={operators}
                            materials={materials}
                            labours={labours}
                            labourSettings={labourSettings}
                            busyLabourIds={busyLabourIds}
                            workTypes={workTypes}
                            templateLocked={!!templateId}
                            onRemove={() => removeChild(childIndex)}
                            busyVehicleIds={busyVehicleIds}
                            busyOperatorIds={busyOperatorIds}
                        />
                    ))}
                    {!templateId && (
                        <Button type="button" variant="outline" size="sm" onClick={() => appendChild({ blockType: "VEHICLE", withOperator: false, enableAutoTimeLogs: true, plannedOvertimeHours: 0, includeWeekendsForAutoLogs: false })}>
                            <Plus className="mr-1 h-3 w-3" /> Add Vehicle Slot
                        </Button>
                    )}
                </div>
            )}
        </div>
    );
}

function DetourChildSlot({ blockIndex, childIndex, form, vehicles, operators, materials, labours, labourSettings, workTypes, templateLocked, onRemove, busyVehicleIds, busyOperatorIds, busyLabourIds }) {
    const childType = form.watch(`blocks.${blockIndex}.detourChildren.${childIndex}.blockType`);
    const childLabourId = form.watch(`blocks.${blockIndex}.detourChildren.${childIndex}.labourTypeId`);
    const childLabourMode = childType === "LABOUR"
        ? (labours.find(l => l.id === childLabourId)?.labourMode ?? labourSettings?.labourMode ?? "QUANTITY")
        : null;
    const childIsPerson = childLabourMode === "PERSON";
    const childLabourOptions = labours.filter(l => (l.labourMode ?? "QUANTITY") === childLabourMode && (!l.inactive || l.id === childLabourId));

    return (
        <div className="border border-border rounded p-3 bg-card space-y-3">
            <div className="flex items-center justify-between">
                <Badge variant="secondary" className="text-xs">{childType}</Badge>
                {!templateLocked && (
                    <Button type="button" variant="ghost" size="sm" onClick={onRemove}><Trash2 className="h-3 w-3" /></Button>
                )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {childType === "VEHICLE" && (
                    <>
                        <FormField control={form.control} name={`blocks.${blockIndex}.detourChildren.${childIndex}.vehicleId`} render={({ field }) => (
                            <FormItem>
                                <FormLabel className="text-xs">Vehicle <span className="text-red-500">*</span></FormLabel>
                                <Select onValueChange={v => field.onChange(parseInt(v))} value={field.value?.toString()}>
                                    <FormControl><SelectTrigger className="h-8"><SelectValue placeholder="Select vehicle" /></SelectTrigger></FormControl>
                                    <SelectContent>{vehicles.map(v => {
                                        const busy = busyVehicleIds?.has(v.id);
                                        return <SelectItem key={v.id} value={v.id.toString()} className={busy ? "text-orange-600 dark:text-orange-400" : ""}>{busy ? "⚠ " : ""}{v.vehicleCode} ({v.regNo || "No Reg"}){busy ? " (Busy)" : ""}</SelectItem>;
                                    })}</SelectContent>
                                </Select>
                            </FormItem>
                        )} />
                        {form.watch(`blocks.${blockIndex}.detourChildren.${childIndex}.withOperator`) && (
                            <FormField control={form.control} name={`blocks.${blockIndex}.detourChildren.${childIndex}.operatorId`} render={({ field }) => (
                                <FormItem>
                                    <FormLabel className="text-xs">Operator <span className="text-red-500">*</span></FormLabel>
                                    <Select onValueChange={v => field.onChange(parseInt(v))} value={field.value?.toString()}>
                                        <FormControl><SelectTrigger className="h-8"><SelectValue placeholder="Select operator" /></SelectTrigger></FormControl>
                                        <SelectContent>{operators.map(o => {
                                            const busy = busyOperatorIds?.has(o.id);
                                            return <SelectItem key={o.id} value={o.id.toString()} className={busy ? "text-orange-600 dark:text-orange-400" : ""}>{busy ? "⚠ " : ""}{o.name}{busy ? " (Busy)" : ""}</SelectItem>;
                                        })}</SelectContent>
                                    </Select>
                                </FormItem>
                            )} />
                        )}
                    </>
                )}
                {childType === "OPERATOR" && (
                    <>
                        <FormField control={form.control} name={`blocks.${blockIndex}.detourChildren.${childIndex}.operatorId`} render={({ field }) => (
                            <FormItem>
                                <FormLabel className="text-xs">Operator <span className="text-red-500">*</span></FormLabel>
                                <Select onValueChange={v => field.onChange(parseInt(v))} value={field.value?.toString()}>
                                    <FormControl><SelectTrigger className="h-8"><SelectValue placeholder="Select operator" /></SelectTrigger></FormControl>
                                    <SelectContent>{operators.map(o => {
                                        const busy = busyOperatorIds?.has(o.id);
                                        return <SelectItem key={o.id} value={o.id.toString()} className={busy ? "text-orange-600 dark:text-orange-400" : ""}>{busy ? "⚠ " : ""}{o.name}{busy ? " (Busy)" : ""}</SelectItem>;
                                    })}</SelectContent>
                                </Select>
                            </FormItem>
                        )} />
                        {workTypes.length > 0 && (
                            <FormField control={form.control} name={`blocks.${blockIndex}.detourChildren.${childIndex}.workType`} render={({ field }) => (
                                <FormItem>
                                    <FormLabel className="text-xs">Work Type</FormLabel>
                                    <Select onValueChange={field.onChange} value={field.value ?? ""}>
                                        <FormControl><SelectTrigger className="h-8"><SelectValue placeholder="Work type" /></SelectTrigger></FormControl>
                                        <SelectContent>{workTypes.map(wt => <SelectItem key={wt.id} value={wt.name}>{wt.name}</SelectItem>)}</SelectContent>
                                    </Select>
                                </FormItem>
                            )} />
                        )}
                    </>
                )}
                {childType === "MATERIAL" && (
                    <>
                        <FormField control={form.control} name={`blocks.${blockIndex}.detourChildren.${childIndex}.materialId`} render={({ field }) => (
                            <FormItem>
                                <FormLabel className="text-xs">Material</FormLabel>
                                <Select disabled={templateLocked} onValueChange={v => field.onChange(parseInt(v))} value={field.value?.toString()}>
                                    <FormControl><SelectTrigger className="h-8"><SelectValue placeholder="Select material" /></SelectTrigger></FormControl>
                                    <SelectContent>{materials.map(m => <SelectItem key={m.id} value={m.id.toString()}>{m.name}</SelectItem>)}</SelectContent>
                                </Select>
                            </FormItem>
                        )} />
                        <FormField control={form.control} name={`blocks.${blockIndex}.detourChildren.${childIndex}.quantity`} render={({ field }) => (
                            <FormItem>
                                <FormLabel className="text-xs">Quantity</FormLabel>
                                <FormControl><Input disabled={templateLocked} type="number" min="1" className="h-8" {...field} onChange={e => field.onChange(parseFloat(e.target.value) || 0)} /></FormControl>
                            </FormItem>
                        )} />
                    </>
                )}
                {childType === "LABOUR" && childIsPerson && (
                    <FormField control={form.control} name={`blocks.${blockIndex}.detourChildren.${childIndex}.labourTypeId`} render={({ field }) => (
                        <FormItem>
                            <FormLabel className="text-xs">Labourer <span className="text-red-500">*</span></FormLabel>
                            <Select onValueChange={v => {
                                field.onChange(parseInt(v));
                                form.setValue(`blocks.${blockIndex}.detourChildren.${childIndex}.quantity`, 1);
                                form.setValue(`blocks.${blockIndex}.detourChildren.${childIndex}.labourMode`, "PERSON");
                            }} value={field.value?.toString()}>
                                <FormControl><SelectTrigger className="h-8"><SelectValue placeholder="Select labourer" /></SelectTrigger></FormControl>
                                <SelectContent>{childLabourOptions.map(l => {
                                    const busy = busyLabourIds?.has(l.id);
                                    return <SelectItem key={l.id} value={l.id.toString()} className={busy ? "text-orange-600 dark:text-orange-400" : ""}>{busy ? "⚠ " : ""}{l.labourType}{busy ? " (Busy)" : ""}</SelectItem>;
                                })}</SelectContent>
                            </Select>
                        </FormItem>
                    )} />
                )}
                {childType === "LABOUR" && !childIsPerson && (
                    <>
                        <FormField control={form.control} name={`blocks.${blockIndex}.detourChildren.${childIndex}.labourTypeId`} render={({ field }) => (
                            <FormItem>
                                <FormLabel className="text-xs">Labour Type</FormLabel>
                                <Select disabled={templateLocked} onValueChange={v => field.onChange(parseInt(v))} value={field.value?.toString()}>
                                    <FormControl><SelectTrigger className="h-8"><SelectValue placeholder="Select type" /></SelectTrigger></FormControl>
                                    <SelectContent>{childLabourOptions.map(l => <SelectItem key={l.id} value={l.id.toString()}>{l.labourType}</SelectItem>)}</SelectContent>
                                </Select>
                            </FormItem>
                        )} />
                        <FormField control={form.control} name={`blocks.${blockIndex}.detourChildren.${childIndex}.quantity`} render={({ field }) => (
                            <FormItem>
                                <FormLabel className="text-xs">Quantity</FormLabel>
                                <FormControl><Input disabled={templateLocked} type="number" min="1" className="h-8" {...field} onChange={e => field.onChange(parseFloat(e.target.value) || 0)} /></FormControl>
                            </FormItem>
                        )} />
                    </>
                )}
            </div>
        </div>
    );
}

// ─── Shared sub-components ───────────────────────────────────────────────────

function BlockDateFields({ blockIndex, form, watchStart, watchEnd, onCheckAvailability }) {
    const blockStart = form.watch(`blocks.${blockIndex}.startDate`);

    return (
        <>
            {/* Start + End always side by side */}
            <div className="md:col-span-2 grid grid-cols-2 gap-4 items-start">
                <FormField control={form.control} name={`blocks.${blockIndex}.startDate`} render={({ field }) => (
                    <FormItem className="flex flex-col">
                        <FormLabel>Block Start Date <span className="text-red-500">*</span></FormLabel>
                        <FormControl><FormattedDatePicker value={field.value} onChange={d => { field.onChange(d); onCheckAvailability(); }} placeholder="Start date" minDate={watchStart} maxDate={watchEnd} /></FormControl>
                        <FormMessage />
                    </FormItem>
                )} />
                <FormField control={form.control} name={`blocks.${blockIndex}.endDate`} render={({ field }) => (
                    <FormItem className="flex flex-col">
                        <FormLabel>Block End Date <span className="text-red-500">*</span></FormLabel>
                        <FormControl><FormattedDatePicker value={field.value} onChange={d => { field.onChange(d); onCheckAvailability(); }} placeholder="End date" minDate={blockStart || watchStart} maxDate={watchEnd} /></FormControl>
                        <FormMessage />
                    </FormItem>
                )} />
            </div>
        </>
    );
}

// A timed shift's clock pattern (start time + duration) repeats every active day in the
// block's date range — same as a legacy block's date range already means "every day
// within this range", just with a specific time window instead of the whole day.
function ShiftFields({ blockIndex, form }) {
    const isTimedShift = form.watch(`blocks.${blockIndex}.isTimedShift`);
    const shiftStartTime = form.watch(`blocks.${blockIndex}.shiftStartTime`);
    const shiftDurationHours = form.watch(`blocks.${blockIndex}.shiftDurationHours`);

    // Planned OT hours is a legacy full-day concept — a timed shift's duration IS the full
    // worked hours, so it doesn't apply. Clear it so a stale value can't linger in form state
    // and resurface if the shift toggle is switched back off.
    useEffect(() => {
        if (isTimedShift) {
            form.setValue(`blocks.${blockIndex}.plannedOvertimeHours`, 0);
        }
    }, [isTimedShift, blockIndex, form]);

    let shiftPreview = null;
    if (isTimedShift && isValidShiftTimeString(shiftStartTime) && isValidShiftDuration(shiftDurationHours)) {
        // The calendar date here is a throwaway — only the time-of-day math matters for the preview.
        const startAt = computeShiftStartAt("2000-01-01", shiftStartTime);
        shiftPreview = formatShiftLabel(startAt, Number(shiftDurationHours));
    }

    return (
        <>
            <FormField control={form.control} name={`blocks.${blockIndex}.isTimedShift`} render={({ field }) => (
                <FormItem className="flex items-center space-x-3 space-y-0 pt-4 col-span-1 md:col-span-2">
                    <FormControl><Checkbox checked={field.value} onCheckedChange={field.onChange} /></FormControl>
                    <div>
                        <FormLabel>Timed Shift</FormLabel>
                        <FormDescription className="text-xs">
                            Book a specific start time + duration instead of a full day — lets this resource run multiple shifts (including overnight) in one day.
                        </FormDescription>
                    </div>
                </FormItem>
            )} />

            {!!isTimedShift && (
                <>
                    <FormField control={form.control} name={`blocks.${blockIndex}.shiftStartTime`} render={({ field }) => (
                        <FormItem className="self-start">
                            <FormLabel>Shift Start Time <span className="text-red-500">*</span></FormLabel>
                            <FormControl><Input type="time" {...field} value={field.value || ""} /></FormControl>
                            <FormMessage />
                        </FormItem>
                    )} />
                    <FormField control={form.control} name={`blocks.${blockIndex}.shiftDurationHours`} render={({ field }) => (
                        <FormItem className="self-start">
                            <FormLabel>Shift Duration (hours) <span className="text-red-500">*</span></FormLabel>
                            <FormControl><Input type="number" step="0.5" min="0.5" max="24" {...field} value={field.value ?? ""} onChange={e => field.onChange(parseFloat(e.target.value) || 0)} /></FormControl>
                            {shiftPreview && (
                                <FormDescription className="text-xs">
                                    {shiftPreview}
                                    {shiftPreview.includes("(+1)") && " — crosses midnight into the next day."}
                                </FormDescription>
                            )}
                            <FormMessage />
                        </FormItem>
                    )} />
                </>
            )}
        </>
    );
}

function BillingCycleField({ blockIndex, form, watchBillingCycle }) {
    return (
        <FormField control={form.control} name={`blocks.${blockIndex}.billingCycle`} render={({ field }) => (
            <FormItem>
                <FormLabel>Billing Cycle Override</FormLabel>
                <Select onValueChange={field.onChange} value={field.value || ""}>
                    <FormControl><SelectTrigger><SelectValue placeholder={`Default (${watchBillingCycle})`} /></SelectTrigger></FormControl>
                    <SelectContent>
                        <SelectItem value="HOURLY">Hourly</SelectItem>
                        <SelectItem value="DAILY">Daily</SelectItem>
                    </SelectContent>
                </Select>
            </FormItem>
        )} />
    );
}

function AutoLogsField({ blockIndex, form }) {
    return (
        <FormField control={form.control} name={`blocks.${blockIndex}.enableAutoTimeLogs`} render={({ field }) => (
            <FormItem className="flex items-center space-x-3 space-y-0 pt-4 col-span-1 md:col-span-2">
                <FormControl><Checkbox checked={field.value} onCheckedChange={field.onChange} /></FormControl>
                <div>
                    <FormLabel className="flex items-center gap-2">Auto-generate Time Logs</FormLabel>
                </div>
            </FormItem>
        )} />
    );
}

function OvertimeField({ blockIndex, form }) {
    // Doesn't apply to timed shifts — the shift's duration already IS the full worked
    // hours (see the "Duration is the full hours" decision for shift support).
    const isTimedShift = form.watch(`blocks.${blockIndex}.isTimedShift`);
    if (isTimedShift) return null;

    return (
        <FormField control={form.control} name={`blocks.${blockIndex}.plannedOvertimeHours`} render={({ field }) => (
            <FormItem>
                <FormLabel>Planned OT Hours/Day</FormLabel>
                <FormControl><Input type="number" step="0.5" min="0" max="24" placeholder="0" {...field} onChange={e => field.onChange(parseFloat(e.target.value) || 0)} /></FormControl>
                <FormMessage />
            </FormItem>
        )} />
    );
}

function WeekendsField({ blockIndex, form, settings }) {
    return (
        <FormField control={form.control} name={`blocks.${blockIndex}.includeWeekendsForAutoLogs`} render={({ field }) => (
            <FormItem className="flex items-center space-x-3 space-y-0 pt-4 col-span-1 md:col-span-2">
                <FormControl><Checkbox checked={field.value} onCheckedChange={field.onChange} /></FormControl>
                <div>
                    <FormLabel>Include Weekends</FormLabel>
                    <FormDescription className="text-xs">
                        Global default: {settings?.includeWeekendsForAutoLogs ? "ON" : "OFF"}
                    </FormDescription>
                </div>
            </FormItem>
        )} />
    );
}

function ConflictDetailLine({ label, c }) {
    return (
        <p>
            {label} already booked on{" "}
            <AssignmentLink assignmentId={c.assignmentId} className="underline font-medium">
                {c.assignmentCode || `Assignment #${c.assignmentId}`}
            </AssignmentLink>
            {" "}({c.project || "N/A"} — {c.customer || "Internal"}){c.blockPosition ? `, block #${c.blockPosition}` : ""}, {new Date(c.startDate).toLocaleDateString()} to {new Date(c.endDate).toLocaleDateString()}.
        </p>
    );
}

function ConflictWarning({ conflict }) {
    return (
        <div className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded p-3">
            <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-red-600 mt-0.5" />
                <div className="text-sm text-red-800 space-y-1">
                    <p className="font-medium">Availability Conflict Detected</p>
                    {conflict.vehicleAvailable === false && (
                        (conflict.vehicleConflicts || []).length > 0
                            ? conflict.vehicleConflicts.map((c, i) => <ConflictDetailLine key={`v-${i}`} label="Vehicle is" c={c} />)
                            : <p>Vehicle is already assigned during this period</p>
                    )}
                    {conflict.operatorAvailable === false && (
                        (conflict.operatorConflicts || []).length > 0
                            ? conflict.operatorConflicts.map((c, i) => <ConflictDetailLine key={`o-${i}`} label="Operator is" c={c} />)
                            : <p>Operator is already assigned during this period</p>
                    )}
                    {conflict.labourPerson && conflict.labourAvailable === false && (
                        (conflict.labourConflicts || []).length > 0
                            ? conflict.labourConflicts.map((c, i) => <ConflictDetailLine key={`l-${i}`} label="Labourer is" c={c} />)
                            : <p>Labourer is already assigned (or not active) during this period</p>
                    )}
                </div>
            </div>
        </div>
    );
}

function TimeLogsWarning() {
    return (
        <div className="bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded p-3 mb-2">
            <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5" />
                <p className="text-sm text-amber-800">Daily logs exist for this block. Use <strong>Replace Vehicle</strong> or <strong>Change Operator</strong> on the Assignment View page to change resources.</p>
            </div>
        </div>
    );
}

function AttachmentRow({ index, fieldId, form, fieldPrefix, onRemove, onFileUpload, uploading }) {
    const handleFileChange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const url = await onFileUpload(file, fieldPrefix, fieldId);
        if (url) {
            form.setValue(`${fieldPrefix}.${index}.url`, url);
            if (!form.getValues(`${fieldPrefix}.${index}.name`)) {
                form.setValue(`${fieldPrefix}.${index}.name`, file.name);
            }
        }
    };

    const fileUrl = form.watch(`${fieldPrefix}.${index}.url`);
    const isPending = fileUrl === PENDING_UPLOAD;

    return (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end border border-border p-4 rounded-lg bg-muted/30">
            <div className="md:col-span-4">
                <FormField control={form.control} name={`${fieldPrefix}.${index}.name`} render={({ field }) => (
                    <FormItem>
                        <FormLabel className="text-xs">Document Name</FormLabel>
                        <FormControl>
                            <Input {...field} placeholder="e.g. Contract Agreement" className="h-9" />
                        </FormControl>
                        <FormMessage />
                    </FormItem>
                )} />
            </div>
            <div className="md:col-span-3">
                <FormField control={form.control} name={`${fieldPrefix}.${index}.url`} render={({ field }) => (
                    <FormItem>
                        <FormLabel className="text-xs">Upload File</FormLabel>
                        <FormControl>
                            <Input 
                                type="file" 
                                onChange={handleFileChange} 
                                disabled={uploading} 
                                className="text-xs h-9 cursor-pointer file:cursor-pointer file:border-0 file:bg-muted file:text-xs file:font-semibold file:h-full file:mr-3 file:px-4 file:text-foreground hover:file:bg-accent file:transition-colors p-0 overflow-hidden" 
                            />
                        </FormControl>
                        {isPending && (
                            <p className="text-[10px] text-amber-600 mt-1 truncate">Selected — will upload when you save</p>
                        )}
                        {fileUrl && !isPending && (
                            <p className="text-[10px] text-green-600 mt-1 truncate">
                                <a href={fileUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">
                                    Uploaded: {fileUrl.split("/").pop()}
                                </a>
                            </p>
                        )}
                        <FormMessage />
                    </FormItem>
                )} />
            </div>
            <div className="md:col-span-4">
                <FormField control={form.control} name={`${fieldPrefix}.${index}.remarks`} render={({ field }) => (
                    <FormItem>
                        <FormLabel className="text-xs">Remarks (Optional)</FormLabel>
                        <FormControl>
                            <Input {...field} value={field.value || ""} placeholder="Add comments..." className="h-9" />
                        </FormControl>
                        <FormMessage />
                    </FormItem>
                )} />
            </div>
            <div className="md:col-span-1 flex justify-end">
                <Button 
                    type="button" 
                    variant="ghost" 
                    size="icon" 
                    onClick={onRemove} 
                    className="hover:bg-red-100 dark:hover:bg-red-500/15 hover:text-red-600 h-9 w-9 text-destructive"
                >
                    <Trash2 className="h-4 w-4" />
                </Button>
            </div>
        </div>
    );
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function constrainBlockDates(form, blockIndex, watchStart, watchEnd, blockStart, blockEnd) {
    const pStart = parseDate(watchStart);
    const pEnd = parseDate(watchEnd);
    const bStart = parseDate(blockStart);
    const bEnd = parseDate(blockEnd);

    if (!bStart && pStart) { form.setValue(`blocks.${blockIndex}.startDate`, pStart); return; }
    if (!bEnd && pEnd) { form.setValue(`blocks.${blockIndex}.endDate`, pEnd); return; }
    if (pStart && bStart && bStart < pStart) form.setValue(`blocks.${blockIndex}.startDate`, pStart);
    if (pEnd && bStart && bStart > pEnd) form.setValue(`blocks.${blockIndex}.startDate`, pEnd);
    if (pStart && bEnd && bEnd < pStart) form.setValue(`blocks.${blockIndex}.endDate`, pStart);
    if (pEnd && bEnd && bEnd > pEnd) form.setValue(`blocks.${blockIndex}.endDate`, pEnd);
    if (bStart && bEnd && bEnd < bStart) form.setValue(`blocks.${blockIndex}.endDate`, bStart);
}
