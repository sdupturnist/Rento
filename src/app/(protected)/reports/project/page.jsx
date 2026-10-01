"use client";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { ReportHeader } from "@/app/Components/reports/ReportHeader";
import { ReportFilterPanel } from "@/app/Components/reports/ReportFilterPanel";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";
import { Label } from "@/app/Components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { Badge } from "@/app/Components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { toast } from "sonner";
import { generateMultiTableReportPDF, generateMultiSheetReportExcel } from "@/app/lib/export-utils";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { useSettings } from "@/app/Components/providers/SettingsProvider";
import { ChevronDown, ChevronRight, Truck, User, Package, HardHat, GitMerge, MapPin, Hash, FileText, Receipt, Banknote, ClipboardList, Clock, Building2 } from "lucide-react";

const statusColors = {
    ACTIVE: "default",
    COMPLETED: "secondary",
    CANCELLED: "destructive",
    STOPPED: "destructive",
    DRAFT: "outline",
    APPROVED: "secondary",
    INVOICED: "default",
    EXPORTED: "secondary",
    SENT: "secondary",
    CONFIRMED: "default",
};

const fmtHours = (n) => (n || 0).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const withProjectTag = (list, project) => list.map((item) => ({ ...item, projectCode: project.projectCode, projectName: project.name }));

const resourceSummaryText = (resources) => [
    resources.vehicles.length > 0 && `${resources.vehicles.length} Vehicle${resources.vehicles.length > 1 ? "s" : ""}`,
    resources.operators.length > 0 && `${resources.operators.length} Operator${resources.operators.length > 1 ? "s" : ""}`,
    resources.materials.length > 0 && `${resources.materials.length} Material${resources.materials.length > 1 ? "s" : ""}`,
    resources.labours.length > 0 && `${resources.labours.length} Labour${resources.labours.length > 1 ? "s" : ""}`,
    resources.detours.length > 0 && `${resources.detours.length} Detour${resources.detours.length > 1 ? "s" : ""}`,
].filter(Boolean).join(", ") || "No resources";

// Builds the full set of export sections (Summary, Assignments, Resources, Timesheets, Invoices, Expenses)
// used by both the PDF and Excel exports, so the exported files carry the same detail as the on-screen report.
function buildExportSections({ projects, grandSummary, combined, currencySymbol }) {
    const showProject = projects.length > 1;

    const summaryRows = showProject
        ? [
            ["Projects Included", projects.map(p => p.project.projectCode).join(", ")],
            ["Total Projects", String(grandSummary.totalProjects)],
            ["Total Assignments", String(grandSummary.totalAssignments)],
            ["Total Timesheets", String(grandSummary.totalTimesheets)],
            ["Total Actual Hours", `${grandSummary.totalActualHours.toFixed(1)} h`],
            ["Total Invoiced", `${currencySymbol} ${grandSummary.totalInvoiced.toFixed(2)}`],
            ["Total Expenses", `${currencySymbol} ${grandSummary.totalExpenses.toFixed(2)}`],
        ]
        : (() => {
            const { project, summary } = projects[0];
            return [
                ["Project", project.name],
                ["Project Code", project.projectCode],
                ["Customer", project.customer?.companyName || "-"],
                ["Location", project.location || "-"],
                ["LPO Number", project.lpoNumber || "-"],
                ["Status", project.status],
                ["Total Assignments", String(summary.totalAssignments)],
                ["Total Timesheets", String(summary.totalTimesheets)],
                ["Total Actual Hours", `${summary.totalActualHours.toFixed(1)} h`],
                ["Total Invoiced", `${currencySymbol} ${summary.totalInvoiced.toFixed(2)}`],
                ["Total Expenses", `${currencySymbol} ${summary.totalExpenses.toFixed(2)}`],
            ];
        })();

    const assignments = showProject ? combined.assignments : projects[0].assignments;
    const timesheets = showProject ? combined.timesheets : projects[0].timesheets;
    const invoices = showProject ? combined.invoices : projects[0].invoices;
    const expenses = showProject ? combined.expenses : projects[0].expenses;

    const projectCol = showProject ? ["Project"] : [];
    const projectVal = (row) => (showProject ? [row.projectCode] : []);

    const assignmentHeaders = [...projectCol, "Assignment", "Internal", "Start Date", "End Date", "Billing Cycle", "Status", "Worked Days", "Regular Hrs", "OT Hrs", "Holiday Hrs", "Resources"];
    const assignmentRows = assignments.map(a => [
        ...projectVal(a),
        a.assignmentCode || "-",
        a.isInternal ? "Yes" : "No",
        format(new Date(a.startDate), "dd MMM yyyy"),
        format(new Date(a.endDate), "dd MMM yyyy"),
        a.billingCycle || "-",
        a.status,
        String(a.actuals.workedDays),
        a.actuals.regularHours.toFixed(1),
        a.actuals.overtimeHours.toFixed(1),
        a.actuals.holidayHours.toFixed(1),
        resourceSummaryText(a.resources),
    ]);

    const resourceHeaders = [...projectCol, "Assignment", "Type", "Resource", "Billing Cycle", "Status", "Planned Qty", "Actual Days", "Actual Hrs/Qty", "OT Hrs", "Est. Cost"];
    const resourceRows = [];
    assignments.forEach((a) => {
        const pushRow = (type, r, label) => resourceRows.push([
            ...projectVal(a),
            a.assignmentCode || "-",
            type,
            label,
            r.billingCycle || "-",
            r.status || "-",
            r.quantity != null ? String(r.quantity) : "-",
            r.actual ? String(r.actual.days) : "-",
            r.actual ? (type === "Material" || (type === "Labour" && r.labourMode !== "PERSON") ? r.actual.quantity : r.actual.workedHours).toFixed(1) : "-",
            r.actual ? r.actual.overtimeHours.toFixed(1) : "-",
            r.actual && r.actual.estimatedCost > 0 ? r.actual.estimatedCost.toFixed(2) : "-",
        ]);
        a.resources.vehicles.forEach(v => pushRow("Vehicle", v, v.vehicleCode));
        a.resources.operators.forEach(op => pushRow("Operator", op, op.name));
        a.resources.materials.forEach(m => pushRow("Material", m, m.name));
        a.resources.labours.forEach(l => pushRow("Labour", l, l.labourType));
        a.resources.detours.forEach(d => pushRow("Detour", d, `${d.templateCode} - ${d.name}`));
    });

    const timesheetHeaders = [...projectCol, "Code", "Period Start", "Period End", "Linked Assignments", "Status", "Regular Hrs", "OT Hrs", "Holiday Hrs", "Total Hrs", "Amount", "Generated At"];
    const timesheetRows = timesheets.map(ts => [
        ...projectVal(ts),
        ts.timesheetCode,
        format(new Date(ts.periodStart), "dd MMM yyyy"),
        format(new Date(ts.periodEnd), "dd MMM yyyy"),
        ts.assignmentCodes?.length ? ts.assignmentCodes.join(", ") : "-",
        ts.status,
        ts.regularHours.toFixed(1),
        ts.overtimeHours.toFixed(1),
        ts.holidayHours.toFixed(1),
        ts.totalHours.toFixed(1),
        ts.totalAmount.toFixed(2),
        ts.generatedAt ? format(new Date(ts.generatedAt), "dd MMM yyyy") : "-",
    ]);

    const invoiceHeaders = [...projectCol, "Invoice #", "Date", "Due Date", "Amount", "Status"];
    const invoiceRows = invoices.map(inv => [
        ...projectVal(inv),
        inv.invoiceNumber || "-",
        inv.date ? format(new Date(inv.date), "dd MMM yyyy") : "-",
        inv.dueDate ? format(new Date(inv.dueDate), "dd MMM yyyy") : "-",
        inv.totalAmount.toFixed(2),
        inv.status,
    ]);

    const expenseHeaders = [...projectCol, "Date", "Code", "Type", "Description", "Assignment", "Status", "Amount"];
    const expenseRows = expenses.map(e => [
        ...projectVal(e),
        e.date ? format(new Date(e.date), "dd MMM yyyy") : "-",
        e.expenseCode || "-",
        e.expenseType?.name || "-",
        e.description || "-",
        e.assignment?.assignmentCode || "Direct",
        e.status,
        e.amount.toFixed(2),
    ]);

    return [
        { heading: "Summary", headers: ["Metric", "Value"], rows: summaryRows },
        { heading: "Assignments", headers: assignmentHeaders, rows: assignmentRows },
        { heading: "Resources", headers: resourceHeaders, rows: resourceRows },
        { heading: "Timesheets", headers: timesheetHeaders, rows: timesheetRows },
        { heading: "Invoices", headers: invoiceHeaders, rows: invoiceRows },
        { heading: "Expenses", headers: expenseHeaders, rows: expenseRows },
    ];
}

function SectionCard({ title, icon: Icon, count, children }) {
    return (
        <Card className="border-border bg-card shadow-xs rounded-xl overflow-hidden">
            <CardHeader className="pb-3 border-b border-border bg-muted/40">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <Icon className="h-4 w-4 text-muted-foreground" />
                    {title}
                    {count !== undefined && (
                        <span className="ml-auto text-xs font-normal text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
                            {count}
                        </span>
                    )}
                </CardTitle>
            </CardHeader>
            <CardContent className="p-0">{children}</CardContent>
        </Card>
    );
}

function ProjectTag({ code, name }) {
    return <span className="font-mono text-xs bg-muted px-1.5 py-0.5 rounded" title={name}>{code}</span>;
}

function AssignmentRow({ assignment, currencySymbol, showProject }) {
    const [expanded, setExpanded] = useState(false);
    const { resources, actuals } = assignment;
    const hasResources =
        resources.vehicles.length + resources.operators.length +
        resources.materials.length + resources.labours.length +
        resources.detours.length > 0;
    const colSpan = showProject ? 9 : 8;

    return (
        <>
            <TableRow
                className={`hover:bg-muted/40 border-border ${hasResources ? "cursor-pointer" : ""}`}
                onClick={() => hasResources && setExpanded(e => !e)}
            >
                <TableCell className="w-8">
                    {hasResources ? (
                        expanded
                            ? <ChevronDown className="h-4 w-4 text-muted-foreground" />
                            : <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    ) : null}
                </TableCell>
                {showProject && (
                    <TableCell><ProjectTag code={assignment.projectCode} name={assignment.projectName} /></TableCell>
                )}
                <TableCell>
                    <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">{assignment.assignmentCode || "-"}</span>
                        {assignment.isInternal && <Badge variant="outline" className="text-[10px] px-1.5 py-0">Internal</Badge>}
                    </div>
                </TableCell>
                <TableCell className="text-sm">{format(new Date(assignment.startDate), "dd MMM yyyy")}</TableCell>
                <TableCell className="text-sm">{format(new Date(assignment.endDate), "dd MMM yyyy")}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{assignment.billingCycle || "-"}</TableCell>
                <TableCell>
                    <Badge variant={statusColors[assignment.status] || "outline"}>{assignment.status}</Badge>
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                    {actuals.workedDays > 0
                        ? `${actuals.workedDays}d · ${fmtHours(actuals.regularHours)}h reg${actuals.overtimeHours > 0 ? ` +${fmtHours(actuals.overtimeHours)}h OT` : ""}`
                        : "No logs yet"}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground text-right">
                    {[
                        resources.vehicles.length > 0 && `${resources.vehicles.length} Vehicle${resources.vehicles.length > 1 ? "s" : ""}`,
                        resources.operators.length > 0 && `${resources.operators.length} Operator${resources.operators.length > 1 ? "s" : ""}`,
                        resources.materials.length > 0 && `${resources.materials.length} Material${resources.materials.length > 1 ? "s" : ""}`,
                        resources.labours.length > 0 && `${resources.labours.length} Labour${resources.labours.length > 1 ? "s" : ""}`,
                        resources.detours.length > 0 && `${resources.detours.length} Detour${resources.detours.length > 1 ? "s" : ""}`,
                    ].filter(Boolean).join(", ") || "No resources"}
                </TableCell>
            </TableRow>
            {expanded && (
                <TableRow className="bg-muted/20">
                    <TableCell colSpan={colSpan} className="p-0">
                        <div className="px-8 py-3 space-y-3">
                            {resources.vehicles.length > 0 && (
                                <div>
                                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1 flex items-center gap-1">
                                        <Truck className="h-3 w-3" /> Vehicles
                                    </p>
                                    <div className="space-y-1">
                                        {resources.vehicles.map((v, i) => (
                                            <div key={i} className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs">
                                                <span className="font-mono bg-muted px-1.5 py-0.5 rounded">{v.vehicleCode}</span>
                                                {v.billingCycle && <span className="text-muted-foreground">{v.billingCycle}</span>}
                                                {v.status && <Badge variant={statusColors[v.status] || "outline"} className="text-[10px] px-1.5 py-0">{v.status}</Badge>}
                                                {v.startDate && (
                                                    <span className="text-muted-foreground">
                                                        {format(new Date(v.startDate), "dd MMM")} → {format(new Date(v.endDate), "dd MMM")}
                                                    </span>
                                                )}
                                                {v.actual && v.actual.days > 0 && (
                                                    <span className="text-muted-foreground">
                                                        {v.actual.days}d worked · {fmtHours(v.actual.workedHours)}h
                                                        {v.actual.overtimeHours > 0 ? ` (${fmtHours(v.actual.overtimeHours)}h OT)` : ""}
                                                        {v.actual.estimatedCost > 0 && <> · <CurrencySymbol symbol={currencySymbol} />{v.actual.estimatedCost.toLocaleString(undefined, { maximumFractionDigits: 0 })}</>}
                                                    </span>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {resources.operators.length > 0 && (
                                <div>
                                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1 flex items-center gap-1">
                                        <User className="h-3 w-3" /> Operators
                                    </p>
                                    <div className="space-y-1">
                                        {resources.operators.map((op, i) => (
                                            <div key={i} className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs">
                                                <span>{op.name}</span>
                                                {op.billingCycle && <span className="text-muted-foreground">{op.billingCycle}</span>}
                                                {op.status && <Badge variant={statusColors[op.status] || "outline"} className="text-[10px] px-1.5 py-0">{op.status}</Badge>}
                                                {op.actual && op.actual.days > 0 && (
                                                    <span className="text-muted-foreground">
                                                        {op.actual.days}d worked · {fmtHours(op.actual.workedHours)}h
                                                        {op.actual.overtimeHours > 0 ? ` (${fmtHours(op.actual.overtimeHours)}h OT)` : ""}
                                                        {op.actual.estimatedCost > 0 && <> · <CurrencySymbol symbol={currencySymbol} />{op.actual.estimatedCost.toLocaleString(undefined, { maximumFractionDigits: 0 })}</>}
                                                    </span>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {resources.materials.length > 0 && (
                                <div>
                                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1 flex items-center gap-1">
                                        <Package className="h-3 w-3" /> Materials
                                    </p>
                                    <div className="space-y-1">
                                        {resources.materials.map((mat, i) => (
                                            <div key={i} className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs">
                                                <span>{mat.name}</span>
                                                {mat.quantity != null && <span className="text-muted-foreground">Planned Qty: {mat.quantity}</span>}
                                                {mat.status && <Badge variant={statusColors[mat.status] || "outline"} className="text-[10px] px-1.5 py-0">{mat.status}</Badge>}
                                                {mat.actual && mat.actual.quantity > 0 && (
                                                    <span className="text-muted-foreground">
                                                        Delivered: {mat.actual.quantity} over {mat.actual.days}d
                                                        {mat.actual.estimatedCost > 0 && <> · <CurrencySymbol symbol={currencySymbol} />{mat.actual.estimatedCost.toLocaleString(undefined, { maximumFractionDigits: 0 })}</>}
                                                    </span>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {resources.labours.length > 0 && (
                                <div>
                                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1 flex items-center gap-1">
                                        <HardHat className="h-3 w-3" /> Labours
                                    </p>
                                    <div className="space-y-1">
                                        {resources.labours.map((lab, i) => (
                                            <div key={i} className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs">
                                                <span>{lab.labourType}</span>
                                                {lab.labourMode !== "PERSON" && lab.quantity != null && <span className="text-muted-foreground">Planned Qty: {lab.quantity}</span>}
                                                {lab.status && <Badge variant={statusColors[lab.status] || "outline"} className="text-[10px] px-1.5 py-0">{lab.status}</Badge>}
                                                {/* Person-mode labourer: hours / OT / cost, exactly like an operator. */}
                                                {lab.labourMode === "PERSON" && lab.actual && lab.actual.days > 0 && (
                                                    <span className="text-muted-foreground">
                                                        {lab.actual.days}d worked · {fmtHours(lab.actual.workedHours)}h
                                                        {lab.actual.overtimeHours > 0 ? ` (${fmtHours(lab.actual.overtimeHours)}h OT)` : ""}
                                                        {lab.actual.estimatedCost > 0 && <> · <CurrencySymbol symbol={currencySymbol} />{lab.actual.estimatedCost.toLocaleString(undefined, { maximumFractionDigits: 0 })}</>}
                                                    </span>
                                                )}
                                                {lab.labourMode !== "PERSON" && lab.actual && lab.actual.quantity > 0 && (
                                                    <span className="text-muted-foreground">
                                                        Delivered: {lab.actual.quantity} over {lab.actual.days}d
                                                        {lab.actual.estimatedCost > 0 && <> · <CurrencySymbol symbol={currencySymbol} />{lab.actual.estimatedCost.toLocaleString(undefined, { maximumFractionDigits: 0 })}</>}
                                                    </span>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {resources.detours.length > 0 && (
                                <div>
                                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1 flex items-center gap-1">
                                        <GitMerge className="h-3 w-3" /> Detour Services
                                    </p>
                                    <div className="space-y-1">
                                        {resources.detours.map((d, i) => (
                                            <div key={i} className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs">
                                                <span className="font-mono bg-muted px-1.5 py-0.5 rounded">{d.templateCode}</span>
                                                <span>{d.name}</span>
                                                {d.startDate && (
                                                    <span className="text-muted-foreground">
                                                        {format(new Date(d.startDate), "dd MMM")} → {format(new Date(d.endDate), "dd MMM")}
                                                    </span>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    </TableCell>
                </TableRow>
            )}
        </>
    );
}

function ProjectOverviewCard({ project }) {
    return (
        <Card className="border-border bg-card shadow-xs rounded-xl">
            <CardContent className="p-5">
                <div className="grid grid-cols-2 md:grid-cols-3 gap-5">
                    <div className="space-y-0.5">
                        <p className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1"><Hash className="h-3 w-3" /> Project Code</p>
                        <p className="font-mono font-semibold text-sm">{project.projectCode}</p>
                    </div>
                    <div className="space-y-0.5">
                        <p className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1"><FileText className="h-3 w-3" /> Project Name</p>
                        <p className="font-semibold text-sm">{project.name}</p>
                    </div>
                    <div className="space-y-0.5">
                        <p className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1"><User className="h-3 w-3" /> Customer</p>
                        <p className="font-semibold text-sm">{project.customer?.companyName || "-"}</p>
                    </div>
                    {project.location && (
                        <div className="space-y-0.5">
                            <p className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1"><MapPin className="h-3 w-3" /> Location</p>
                            <p className="font-semibold text-sm">{project.location}</p>
                        </div>
                    )}
                    {project.lpoNumber && (
                        <div className="space-y-0.5">
                            <p className="text-xs text-muted-foreground uppercase tracking-wider">LPO Number</p>
                            <p className="font-semibold text-sm">{project.lpoNumber}</p>
                        </div>
                    )}
                    <div className="space-y-0.5">
                        <p className="text-xs text-muted-foreground uppercase tracking-wider">Status</p>
                        <Badge variant={statusColors[project.status] || "outline"}>{project.status}</Badge>
                    </div>
                </div>
            </CardContent>
        </Card>
    );
}

function ProjectsIncludedCard({ projects }) {
    const customerNames = [...new Set(projects.map(p => p.customer?.companyName).filter(Boolean))];
    return (
        <Card className="border-border bg-card shadow-xs rounded-xl">
            <CardContent className="p-5 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                    <p className="text-xs text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                        <Building2 className="h-3 w-3" /> Projects Included ({projects.length})
                    </p>
                    <p className="text-xs text-muted-foreground">
                        {customerNames.length === 1 ? customerNames[0] : customerNames.length > 1 ? `${customerNames.length} customers` : ""}
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {projects.map(p => (
                        <span key={p.id} className="text-xs bg-muted px-2 py-1 rounded-md">
                            <span className="font-mono">{p.projectCode}</span> — {p.name}
                        </span>
                    ))}
                </div>
            </CardContent>
        </Card>
    );
}

function ReportBody({ assignments, timesheets, invoices, expenses, summary, currencySymbol, showProject }) {
    const tiles = [
        showProject && summary.totalProjects != null && { label: "Projects", value: summary.totalProjects, icon: Building2, color: "text-primary" },
        { label: "Assignments", value: summary.totalAssignments, icon: ClipboardList, color: "text-blue-600 dark:text-blue-400" },
        { label: "Timesheets", value: summary.totalTimesheets, icon: FileText, color: "text-purple-600 dark:text-purple-400" },
        { label: "Actual Hours", value: `${fmtHours(summary.totalActualHours)} h`, icon: Clock, color: "text-cyan-600 dark:text-cyan-400" },
        { label: "Total Invoiced", value: `${currencySymbol} ${summary.totalInvoiced.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, icon: Receipt, color: "text-emerald-600 dark:text-emerald-400" },
        summary.totalExpenses > 0 && { label: "Total Expenses", value: `${currencySymbol} ${summary.totalExpenses.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, icon: Banknote, color: "text-amber-600 dark:text-amber-400" },
    ].filter(Boolean);

    const assignmentEmptyColSpan = showProject ? 9 : 8;
    const timesheetEmptyColSpan = showProject ? 8 : 7;
    const invoiceEmptyColSpan = showProject ? 6 : 5;
    const expenseTotalColSpan = showProject ? 7 : 6;

    return (
        <div className="space-y-6">
            {/* Summary Totals */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                {tiles.map(({ label, value, icon: Icon, color }) => (
                    <Card key={label} className="border-border bg-card shadow-xs rounded-xl">
                        <CardContent className="p-4 flex items-center gap-3">
                            <div className={`p-2 rounded-lg bg-muted/50 ${color}`}>
                                <Icon className="h-5 w-5" />
                            </div>
                            <div>
                                <p className="text-xs text-muted-foreground">{label}</p>
                                <p className={`font-bold text-sm ${color}`}>{value}</p>
                            </div>
                        </CardContent>
                    </Card>
                ))}
            </div>

            {/* Assignments */}
            <SectionCard title="Assignments" icon={ClipboardList} count={assignments.length}>
                <Table>
                    <TableHeader className="bg-muted/40">
                        <TableRow className="hover:bg-transparent border-border">
                            <TableHead className="w-8 h-10" />
                            {showProject && <TableHead className="h-10">Project</TableHead>}
                            <TableHead className="h-10">Assignment</TableHead>
                            <TableHead className="h-10">Start Date</TableHead>
                            <TableHead className="h-10">End Date</TableHead>
                            <TableHead className="h-10">Billing</TableHead>
                            <TableHead className="h-10">Status</TableHead>
                            <TableHead className="h-10">Actual Hours</TableHead>
                            <TableHead className="h-10 text-right">Resources</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {assignments.length === 0 ? (
                            <TableRow><TableCell colSpan={assignmentEmptyColSpan} className="h-20 text-center text-muted-foreground">No assignments found.</TableCell></TableRow>
                        ) : (
                            assignments.map(a => (
                                <AssignmentRow key={a.id} assignment={a} currencySymbol={currencySymbol} showProject={showProject} />
                            ))
                        )}
                    </TableBody>
                </Table>
            </SectionCard>

            {/* Timesheets */}
            <SectionCard title="Timesheets" icon={FileText} count={timesheets.length}>
                <Table>
                    <TableHeader className="bg-muted/40">
                        <TableRow className="hover:bg-transparent border-border">
                            {showProject && <TableHead className="h-10">Project</TableHead>}
                            <TableHead className="h-10">Code</TableHead>
                            <TableHead className="h-10">Period</TableHead>
                            <TableHead className="h-10">Assignments</TableHead>
                            <TableHead className="h-10">Status</TableHead>
                            <TableHead className="h-10 text-right">Hours (Reg/OT/Hol)</TableHead>
                            <TableHead className="h-10 text-right">Amount</TableHead>
                            <TableHead className="h-10">Generated At</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {timesheets.length === 0 ? (
                            <TableRow><TableCell colSpan={timesheetEmptyColSpan} className="h-20 text-center text-muted-foreground">No timesheets found.</TableCell></TableRow>
                        ) : (
                            timesheets.map(ts => (
                                <TableRow key={ts.id} className="hover:bg-muted/40 border-border">
                                    {showProject && <TableCell><ProjectTag code={ts.projectCode} name={ts.projectName} /></TableCell>}
                                    <TableCell><span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">{ts.timesheetCode}</span></TableCell>
                                    <TableCell className="text-sm">{format(new Date(ts.periodStart), "dd MMM")} → {format(new Date(ts.periodEnd), "dd MMM yyyy")}</TableCell>
                                    <TableCell className="text-xs text-muted-foreground max-w-[220px] truncate">
                                        {ts.assignmentCodes?.length ? ts.assignmentCodes.join(", ") : "-"}
                                    </TableCell>
                                    <TableCell><Badge variant={statusColors[ts.status] || "outline"}>{ts.status}</Badge></TableCell>
                                    <TableCell className="text-right text-xs text-muted-foreground">
                                        {fmtHours(ts.regularHours)} / {fmtHours(ts.overtimeHours)} / {fmtHours(ts.holidayHours)}
                                    </TableCell>
                                    <TableCell className="text-right text-sm font-medium">
                                        <CurrencySymbol symbol={currencySymbol} />{ts.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </TableCell>
                                    <TableCell className="text-sm text-muted-foreground">{ts.generatedAt ? format(new Date(ts.generatedAt), "dd MMM yyyy") : "-"}</TableCell>
                                </TableRow>
                            ))
                        )}
                    </TableBody>
                </Table>
            </SectionCard>

            {/* Invoices */}
            <SectionCard title="Invoices" icon={Receipt} count={invoices.length}>
                <Table>
                    <TableHeader className="bg-muted/40">
                        <TableRow className="hover:bg-transparent border-border">
                            {showProject && <TableHead className="h-10">Project</TableHead>}
                            <TableHead className="h-10">Invoice #</TableHead>
                            <TableHead className="h-10">Date</TableHead>
                            <TableHead className="h-10">Due Date</TableHead>
                            <TableHead className="h-10 text-right">Amount</TableHead>
                            <TableHead className="h-10">Status</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {invoices.length === 0 ? (
                            <TableRow><TableCell colSpan={invoiceEmptyColSpan} className="h-20 text-center text-muted-foreground">No invoices found.</TableCell></TableRow>
                        ) : (
                            invoices.map(inv => (
                                <TableRow key={inv.id} className="hover:bg-muted/40 border-border">
                                    {showProject && <TableCell><ProjectTag code={inv.projectCode} name={inv.projectName} /></TableCell>}
                                    <TableCell><span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">{inv.invoiceNumber || "-"}</span></TableCell>
                                    <TableCell className="text-sm">{inv.date ? format(new Date(inv.date), "dd MMM yyyy") : "-"}</TableCell>
                                    <TableCell className="text-sm">{inv.dueDate ? format(new Date(inv.dueDate), "dd MMM yyyy") : "-"}</TableCell>
                                    <TableCell className="text-right text-sm font-medium">
                                        <CurrencySymbol symbol={currencySymbol} />{inv.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </TableCell>
                                    <TableCell><Badge variant={statusColors[inv.status] || "outline"}>{inv.status}</Badge></TableCell>
                                </TableRow>
                            ))
                        )}
                    </TableBody>
                </Table>
            </SectionCard>

            {/* Expenses — only shown when there is at least one expense in scope */}
            {expenses.length > 0 && (
                <SectionCard title="Expenses" icon={Banknote} count={expenses.length}>
                    <Table>
                        <TableHeader className="bg-muted/40">
                            <TableRow className="hover:bg-transparent border-border">
                                {showProject && <TableHead className="h-10">Project</TableHead>}
                                <TableHead className="h-10">Date</TableHead>
                                <TableHead className="h-10">Code</TableHead>
                                <TableHead className="h-10">Type</TableHead>
                                <TableHead className="h-10">Description</TableHead>
                                <TableHead className="h-10">Assignment</TableHead>
                                <TableHead className="h-10">Status</TableHead>
                                <TableHead className="h-10 text-right">Amount</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {expenses.map(e => (
                                <TableRow key={e.id} className="hover:bg-muted/40 border-border">
                                    {showProject && <TableCell><ProjectTag code={e.projectCode} name={e.projectName} /></TableCell>}
                                    <TableCell className="text-sm">{e.date ? format(new Date(e.date), "dd MMM yyyy") : "-"}</TableCell>
                                    <TableCell><span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">{e.expenseCode || "-"}</span></TableCell>
                                    <TableCell className="text-sm">{e.expenseType?.name || "-"}</TableCell>
                                    <TableCell className="text-sm text-muted-foreground max-w-[200px] truncate">{e.description || "-"}</TableCell>
                                    <TableCell className="text-xs">
                                        {e.assignment?.assignmentCode
                                            ? <span className="font-mono bg-muted px-1.5 py-0.5 rounded">{e.assignment.assignmentCode}</span>
                                            : <span className="text-muted-foreground">Direct</span>}
                                    </TableCell>
                                    <TableCell><Badge variant={statusColors[e.status] || "outline"}>{e.status}</Badge></TableCell>
                                    <TableCell className="text-right text-sm font-medium">
                                        <CurrencySymbol symbol={currencySymbol} />{e.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </TableCell>
                                </TableRow>
                            ))}
                            <TableRow className="bg-muted/60 font-semibold">
                                <TableCell colSpan={expenseTotalColSpan} className="text-right text-sm">Total Expenses:</TableCell>
                                <TableCell className="text-right text-sm text-amber-600 dark:text-amber-400">
                                    <CurrencySymbol symbol={currencySymbol} />{summary.totalExpenses.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </TableCell>
                            </TableRow>
                        </TableBody>
                    </Table>
                </SectionCard>
            )}
        </div>
    );
}

export default function ProjectReportPage() {
    const { currencySymbol } = useSettings();
    const [customerId, setCustomerId] = useState("all");
    const [projectId, setProjectId] = useState("");
    const [startDate, setStartDate] = useState(undefined);
    const [endDate, setEndDate] = useState(undefined);

    const { data: customers = [] } = useQuery({
        queryKey: ["clients"],
        queryFn: async () => {
            const res = await fetch("/api/clients");
            const data = await res.json();
            return Array.isArray(data) ? data : [];
        },
    });

    const { data: projectOptions = [] } = useQuery({
        queryKey: ["projects", customerId],
        queryFn: async () => {
            const url = customerId !== "all" ? `/api/projects?customerId=${customerId}` : "/api/projects";
            const res = await fetch(url);
            const data = await res.json();
            return Array.isArray(data) ? data : [];
        },
    });

    const { data: reportData, isLoading, error: reportError } = useQuery({
        queryKey: ["report-project", projectId, customerId, startDate?.toISOString(), endDate?.toISOString()],
        queryFn: async () => {
            const params = new URLSearchParams({ projectId });
            if (projectId === "all") params.append("customerId", customerId);
            if (startDate) params.append("startDate", startDate.toISOString());
            if (endDate) params.append("endDate", endDate.toISOString());
            const res = await fetch(`/api/reports/project?${params.toString()}`);
            if (!res.ok) throw new Error("Failed to fetch project report");
            return res.json();
        },
        enabled: !!projectId,
    });

    const clearFilters = () => {
        setCustomerId("all");
        setProjectId("");
        setStartDate(undefined);
        setEndDate(undefined);
    };

    const { projects = [], grandSummary } = reportData || {};

    // When multiple projects are in scope, merge everything into one combined,
    // chronologically sorted report instead of showing separate per-project blocks.
    const combined = useMemo(() => {
        if (!projects || projects.length <= 1) return null;
        const assignments = projects
            .flatMap(p => withProjectTag(p.assignments, p.project))
            .sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
        const timesheets = projects
            .flatMap(p => withProjectTag(p.timesheets, p.project))
            .sort((a, b) => new Date(b.periodStart) - new Date(a.periodStart));
        const invoices = projects
            .flatMap(p => withProjectTag(p.invoices, p.project))
            .sort((a, b) => new Date(b.date) - new Date(a.date));
        const expenses = projects
            .flatMap(p => withProjectTag(p.expenses, p.project))
            .sort((a, b) => new Date(b.date) - new Date(a.date));
        return { assignments, timesheets, invoices, expenses };
    }, [projects]);

    const handleExportPDF = async () => {
        if (!reportData || projects.length === 0) return;
        try {
            const sections = buildExportSections({ projects, grandSummary, combined, currencySymbol });
            const filenameBase = projects.length === 1 ? projects[0].project.projectCode : "combined";
            await generateMultiTableReportPDF("Project Report", sections, `project-${filenameBase}-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("PDF exported successfully");
        } catch {
            toast.error("Failed to export PDF");
        }
    };

    const handleExportExcel = () => {
        if (!reportData || projects.length === 0) return;
        try {
            const sections = buildExportSections({ projects, grandSummary, combined, currencySymbol });
            const filenameBase = projects.length === 1 ? projects[0].project.projectCode : "combined";
            generateMultiSheetReportExcel("Project Report", sections, `project-${filenameBase}-${format(new Date(), "yyyy-MM-dd")}`);
            toast.success("Excel exported successfully");
        } catch {
            toast.error("Failed to export Excel");
        }
    };

    return (
        <div className="p-6 space-y-6">
            <ReportHeader
                title="Project Report"
                description="Full project overview — assignments, timesheets, invoices and expenses"
                backHref="/reports"
                onExportPDF={handleExportPDF}
                onExportExcel={handleExportExcel}
            />

            <ReportFilterPanel onClear={clearFilters}>
                <div className="space-y-2">
                    <Label>Customer</Label>
                    <Select value={customerId} onValueChange={(val) => { setCustomerId(val); setProjectId(""); }}>
                        <SelectTrigger><SelectValue placeholder="All Customers" /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All Customers</SelectItem>
                            {customers.map(c => <SelectItem key={c.id} value={String(c.id)}>{c.companyName}</SelectItem>)}
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-2">
                    <Label>Project <span className="text-red-500">*</span></Label>
                    <Select value={projectId} onValueChange={setProjectId}>
                        <SelectTrigger><SelectValue placeholder="Select Project" /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All Projects</SelectItem>
                            {projectOptions.map(p => <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>)}
                        </SelectContent>
                    </Select>
                </div>
                <div className="space-y-2">
                    <Label>From Date</Label>
                    <FormattedDatePicker value={startDate} onChange={setStartDate} placeholder="Select start date" />
                </div>
                <div className="space-y-2">
                    <Label>To Date</Label>
                    <FormattedDatePicker value={endDate} onChange={setEndDate} placeholder="Select end date" />
                </div>
            </ReportFilterPanel>

            {!projectId && (
                <div className="h-48 flex items-center justify-center text-muted-foreground border-2 border-dashed border-border rounded-xl">
                    <p>Select a project (or "All Projects") to view its report</p>
                </div>
            )}

            {projectId && isLoading && (
                <div className="h-48 flex items-center justify-center text-muted-foreground">
                    <p>Loading report...</p>
                </div>
            )}

            {projectId && reportError && !isLoading && (
                <div className="h-48 flex items-center justify-center rounded-xl border-2 border-dashed border-red-200 dark:border-red-500/30">
                    <div className="text-center space-y-1">
                        <p className="text-red-500 font-medium">Failed to load report</p>
                        <p className="text-xs text-muted-foreground">{reportError?.message || "Unknown error"}</p>
                    </div>
                </div>
            )}

            {reportData && projects.length === 0 && (
                <div className="h-48 flex items-center justify-center text-muted-foreground border-2 border-dashed border-border rounded-xl">
                    <p>No projects found for the selected customer.</p>
                </div>
            )}

            {reportData && projects.length === 1 && (
                <div className="space-y-6">
                    <ProjectOverviewCard project={projects[0].project} />
                    <ReportBody
                        assignments={projects[0].assignments}
                        timesheets={projects[0].timesheets}
                        invoices={projects[0].invoices}
                        expenses={projects[0].expenses}
                        summary={projects[0].summary}
                        currencySymbol={currencySymbol}
                        showProject={false}
                    />
                </div>
            )}

            {reportData && projects.length > 1 && combined && (
                <div className="space-y-6">
                    <ProjectsIncludedCard projects={projects.map(p => p.project)} />
                    <ReportBody
                        assignments={combined.assignments}
                        timesheets={combined.timesheets}
                        invoices={combined.invoices}
                        expenses={combined.expenses}
                        summary={grandSummary}
                        currencySymbol={currencySymbol}
                        showProject={true}
                    />
                </div>
            )}
        </div>
    );
}
