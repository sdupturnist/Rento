"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/app/Components/ui/button";
import { Badge } from "@/app/Components/ui/badge";
import { Checkbox } from "@/app/Components/ui/checkbox";
import { ArrowLeft, Edit } from "lucide-react";
import { InvoiceTemplate } from "@/app/Components/invoices/InvoiceTemplate";
import { InvoiceActions } from "@/app/Components/invoices/InvoiceActions";
import { InvoiceSendButton } from "@/app/Components/invoices/InvoiceSendButton";
import { buildInvoiceDisplayItems, hasOnlyBundledDetourItems, hasUnbundledDetourItems } from "@/app/lib/invoice-display";

export function InvoiceDetailClient({ invoice, settings, companySettings, branding, canEdit }) {
    const [showOperator, setShowOperator] = useState(!!invoice.showOperatorInPdf);
    const [groupDetour, setGroupDetour] = useState(!!invoice.groupDetourInPdf);
    const items = invoice.items || [];
    const showOperatorToggle = !hasOnlyBundledDetourItems(items);
    const showGroupDetourToggle = hasUnbundledDetourItems(items);

    const displayItems = useMemo(() => buildInvoiceDisplayItems(items, { showOperator, groupDetour }), [items, showOperator, groupDetour]);
    const displayInvoice = { ...invoice, items: displayItems };
    const showPdfOptions = showOperatorToggle || showGroupDetourToggle;

    const handlePdfPreferencesChange = async (newShowOperator, newGroupDetour) => {
        setShowOperator(newShowOperator);
        setGroupDetour(newGroupDetour);
        try {
            await fetch(`/api/invoices/${invoice.id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "update-pdf-preferences",
                    showOperatorInPdf: newShowOperator,
                    groupDetourInPdf: newGroupDetour,
                })
            });
        } catch {
            // best-effort; the live preview already reflects the choice
        }
    };

    return (<>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 print:hidden">
            <div className="flex items-center space-x-2">
                <Button variant="ghost" size="icon" asChild>
                    <Link href="/invoices">
                        <ArrowLeft className="h-4 w-4"/>
                    </Link>
                </Button>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Invoice Details</h2>
                {invoice.sentAt && (
                    <Badge variant="outline" className="border-green-600 text-green-700 dark:text-green-400">Sent</Badge>
                )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {canEdit && (
                    <Button asChild variant="outline" size="sm">
                        <Link href={`/invoices/${invoice.id}/edit`} className="flex items-center gap-2">
                            <Edit className="h-4 w-4" /> Edit Invoice
                        </Link>
                    </Button>
                )}
                <InvoiceSendButton invoiceId={invoice.id}/>
                <InvoiceActions invoice={invoice} companySettings={companySettings} branding={branding} showOperator={showOperator} groupDetour={groupDetour}/>
            </div>
        </div>

        {showPdfOptions && (
            <div className="flex flex-wrap items-center gap-4 print:hidden">
                {showOperatorToggle && (
                    <div className="flex items-center gap-2">
                        <Checkbox id="show-operator-pdf" checked={showOperator} onCheckedChange={(checked) => handlePdfPreferencesChange(checked, groupDetour)} />
                        <label htmlFor="show-operator-pdf" className="text-sm text-muted-foreground cursor-pointer select-none">
                            Show Operator in PDF
                        </label>
                    </div>
                )}
                {showGroupDetourToggle && (
                    <div className="flex items-center gap-2">
                        <Checkbox id="group-detour-pdf" checked={groupDetour} onCheckedChange={(checked) => handlePdfPreferencesChange(showOperator, checked)} />
                        <label htmlFor="group-detour-pdf" className="text-sm text-muted-foreground cursor-pointer select-none">
                            Group Detour Service in PDF
                        </label>
                    </div>
                )}
            </div>
        )}

        <div className="bg-white/50 dark:bg-slate-900/50 backdrop-blur-sm border border-slate-200/60 dark:border-slate-800/60 rounded-2xl shadow-sm overflow-x-auto print:overflow-visible print:w-full">
            <div className="min-w-[768px] sm:min-w-0">
                <InvoiceTemplate invoice={displayInvoice} settings={settings} companySettings={companySettings} branding={branding}/>
            </div>
        </div>
    </>);
}
