"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/app/Components/ui/button";
import { Checkbox } from "@/app/Components/ui/checkbox";
import { ArrowLeft, Edit, History, CalendarCheck } from "lucide-react";
import { format } from "date-fns";
import { QuoteTemplate } from "@/app/Components/quotes/QuoteTemplate";
import { QuoteActions } from "@/app/Components/quotes/QuoteActions";
import { QuoteSendButton } from "@/app/Components/quotes/QuoteSendButton";
import { QuoteStatusBadge } from "@/app/Components/quotes/QuoteStatusBadge";
import { buildQuoteDisplayItems, hasOperatorItems, hasDetourChildren, hasHourlyItems, hasNarrationItems } from "@/app/lib/quote-display";

export function QuoteDetailClient({ quote, companySettings, branding, canEdit, canViewAssignments = true }) {
    const [showOperator, setShowOperator] = useState(!!quote.showOperatorInPdf);
    const [groupDetour, setGroupDetour] = useState(!!quote.groupDetourInPdf);
    const [showInDays, setShowInDays] = useState(!!quote.showInDaysInPdf);
    const [showNarration, setShowNarration] = useState(quote.showNarrationInPdf === undefined ? true : !!quote.showNarrationInPdf);

    const items = quote.items || [];
    const showOperatorToggle = hasOperatorItems(items);
    const showGroupDetourToggle = hasDetourChildren(items);
    const showInDaysToggle = hasHourlyItems(items);
    const showNarrationToggle = hasNarrationItems(items);
    const fullDayHours = Number(quote.fullDayHoursSnapshot || companySettings?.fullDayHours || 8);

    const displayItems = useMemo(
        () => buildQuoteDisplayItems(items, { showOperator, groupDetour, showInDays, showNarration, fullDayHours }),
        [items, showOperator, groupDetour, showInDays, showNarration, fullDayHours]
    );
    const displayQuote = { ...quote, items: displayItems };
    const showPdfOptions = showOperatorToggle || showGroupDetourToggle || showInDaysToggle || showNarrationToggle;

    const handlePdfPreferencesChange = async (next) => {
        setShowOperator(next.showOperator);
        setGroupDetour(next.groupDetour);
        setShowInDays(next.showInDays);
        setShowNarration(next.showNarration);
        try {
            await fetch(`/api/quotes/${quote.id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "update-pdf-preferences",
                    showOperatorInPdf: next.showOperator,
                    groupDetourInPdf: next.groupDetour,
                    showInDaysInPdf: next.showInDays,
                    showNarrationInPdf: next.showNarration,
                }),
            });
        } catch {
            // best-effort; the live preview already reflects the choice
        }
    };

    return (<>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 print:hidden">
            <div className="flex items-center space-x-2">
                <Button variant="ghost" size="icon" asChild>
                    <Link href="/quotes"><ArrowLeft className="h-4 w-4"/></Link>
                </Button>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Quote Details</h2>
                <QuoteStatusBadge status={quote.effectiveStatus} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {canEdit && !["ACCEPTED", "SUPERSEDED"].includes(quote.status) && (
                    <Button asChild variant="outline" size="sm">
                        <Link href={`/quotes/${quote.id}/edit`} className="flex items-center gap-2">
                            <Edit className="h-4 w-4" /> Edit
                        </Link>
                    </Button>
                )}
                <QuoteSendButton quoteId={quote.id} />
                <QuoteActions quote={quote} companySettings={companySettings} branding={branding}
                    showOperator={showOperator} groupDetour={groupDetour} showInDays={showInDays} showNarration={showNarration} />
            </div>
        </div>

        <RevisionHistory revisions={quote.revisions} currentId={quote.id} />

        <LinkedAssignments assignments={quote.assignments} canView={canViewAssignments} />

        {showPdfOptions && (
            <div className="flex flex-wrap items-center gap-4 print:hidden">
                {showOperatorToggle && (
                    <div className="flex items-center gap-2">
                        <Checkbox id="show-operator-pdf" checked={showOperator}
                            onCheckedChange={(checked) => handlePdfPreferencesChange({ showOperator: checked, groupDetour, showInDays, showNarration })} />
                        <label htmlFor="show-operator-pdf" className="text-sm text-muted-foreground cursor-pointer select-none">Show Operator in PDF</label>
                    </div>
                )}
                {showGroupDetourToggle && (
                    <div className="flex items-center gap-2">
                        <Checkbox id="group-detour-pdf" checked={groupDetour}
                            onCheckedChange={(checked) => handlePdfPreferencesChange({ showOperator, groupDetour: checked, showInDays, showNarration })} />
                        <label htmlFor="group-detour-pdf" className="text-sm text-muted-foreground cursor-pointer select-none">Group Detour Service in PDF</label>
                    </div>
                )}
                {showInDaysToggle && (
                    <div className="flex items-center gap-2">
                        <Checkbox id="show-in-days-pdf" checked={showInDays}
                            onCheckedChange={(checked) => handlePdfPreferencesChange({ showOperator, groupDetour, showInDays: checked, showNarration })} />
                        <label htmlFor="show-in-days-pdf" className="text-sm text-muted-foreground cursor-pointer select-none">Show in Days</label>
                    </div>
                )}
                {showNarrationToggle && (
                    <div className="flex items-center gap-2">
                        <Checkbox id="show-narration-pdf" checked={showNarration}
                            onCheckedChange={(checked) => handlePdfPreferencesChange({ showOperator, groupDetour, showInDays, showNarration: checked })} />
                        <label htmlFor="show-narration-pdf" className="text-sm text-muted-foreground cursor-pointer select-none">Show Narration</label>
                    </div>
                )}
            </div>
        )}

        <div className="bg-card border border-border rounded-xl shadow-xs overflow-x-auto print:overflow-visible print:w-full">
            <div className="min-w-[768px] sm:min-w-0">
                <QuoteTemplate quote={displayQuote} companySettings={companySettings} branding={branding}/>
            </div>
        </div>
    </>);
}

/**
 * Assignments booked from this quote (any revision of the same quote number), linked from the
 * assignment form's optional Quotation field.
 */
function LinkedAssignments({ assignments, canView }) {
    const list = assignments || [];
    return (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <CalendarCheck className="h-3.5 w-3.5" /> Assignment:
            </span>
            {list.length === 0 ? (
                <span className="text-xs px-2.5 py-1 rounded-full border border-dashed border-border text-muted-foreground">
                    Not created yet
                </span>
            ) : list.map((a) => {
                const label = `${a.assignmentCode} · ${a.status}${a.startDate ? ` · ${format(new Date(a.startDate), "dd MMM yyyy")}${a.endDate ? ` – ${format(new Date(a.endDate), "dd MMM yyyy")}` : ""}` : ""}${a.quoteRevision > 1 ? ` · Rev ${a.quoteRevision}` : ""}`;
                const cls = "text-xs px-2.5 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
                return canView ? (
                    <Link key={a.id} href={`/assignments/${a.id}`} className={`${cls} hover:bg-emerald-500/20 transition-colors`}>{label}</Link>
                ) : (
                    <span key={a.id} className={cls}>{label}</span>
                );
            })}
        </div>
    );
}

/**
 * Revising a quote never deletes anything — the prior revision stays in the
 * `quotes` table with status SUPERSEDED / isCurrent=0, and GET /api/quotes/[id]
 * already returns every revision sharing the same quoteNumber (see
 * quotes/[id]/route.js). Without this strip that data had nowhere to surface: the
 * quotes list only shows isCurrent=1, so a superseded revision was reachable only
 * by typing its numeric id into the URL directly.
 */
function RevisionHistory({ revisions, currentId }) {
    if (!revisions || revisions.length <= 1) return null;
    const sorted = [...revisions].sort((a, b) => a.revision - b.revision);

    return (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <History className="h-3.5 w-3.5" /> Revisions:
            </span>
            {sorted.map((rev) => {
                const isActive = rev.id === currentId;
                const label = `Rev ${rev.revision}${rev.isCurrent ? " (Current)" : ""}`;
                return isActive ? (
                    <span key={rev.id} className="text-xs font-semibold px-2.5 py-1 rounded-full bg-primary/10 text-primary border border-primary/30">
                        {label}
                    </span>
                ) : (
                    <Link key={rev.id} href={`/quotes/${rev.id}`}
                        className="text-xs px-2.5 py-1 rounded-full border border-border text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                        {label}{rev.status === "SUPERSEDED" ? " · Superseded" : ""}
                    </Link>
                );
            })}
        </div>
    );
}
