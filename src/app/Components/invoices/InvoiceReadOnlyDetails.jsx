"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Paperclip, ExternalLink, FileCheck, Info, FileText } from "lucide-react";
import { format } from "date-fns";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { useSettings } from "@/app/Components/providers/SettingsProvider";

export function InvoiceReadOnlyDetails({ invoice }) {
    const { currencySymbol } = useSettings();

    const hasLpo = invoice.lpoNumber || invoice.lpoAttachmentPath;
    const hasAdjustment = Number(invoice.adjustmentAmount) !== 0 || invoice.adjustmentNote;
    const attachments = Array.isArray(invoice.attachments)
        ? invoice.attachments
        : (invoice.attachmentPath ? [{ filePath: invoice.attachmentPath, fileName: invoice.attachmentName, isSignedTimesheet: invoice.isSignedTimesheet, signatureDate: invoice.signatureDate }] : []);
    const hasAttachment = attachments.length > 0 || invoice.isSignedTimesheet;

    if (!hasLpo && !hasAdjustment && !hasAttachment && !invoice.notes) {
        return null;
    }

    return (
        <div className="space-y-6">
            <div className="grid gap-6 md:grid-cols-3">
            {/* LPO Reference Section */}
            {hasLpo ? (
                <Card className="border-border bg-card shadow-xs rounded-xl">
                    <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-semibold flex items-center gap-2 text-foreground">
                            <FileText className="h-4 w-4 text-muted-foreground" />
                            LPO Reference
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <div className="space-y-1">
                            <span className="text-xs text-muted-foreground block">LPO Number</span>
                            <span className="text-sm font-medium text-foreground">
                                {invoice.lpoNumber || "—"}
                            </span>
                        </div>
                        {invoice.lpoAttachmentPath && (
                            <div className="space-y-1">
                                <span className="text-xs text-muted-foreground block">LPO Document</span>
                                <a
                                    href={invoice.lpoAttachmentPath}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-primary hover:underline text-sm font-medium mt-0.5"
                                >
                                    <Paperclip className="h-3.5 w-3.5 shrink-0" />
                                    {invoice.lpoAttachmentName || "View LPO Document"}
                                    <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                            </div>
                        )}
                    </CardContent>
                </Card>
            ) : (
                <Card className="border-border bg-card shadow-xs rounded-xl opacity-50">
                    <CardContent className="p-6 flex items-center justify-center h-full text-muted-foreground text-sm italic">
                        No LPO reference provided.
                    </CardContent>
                </Card>
            )}

            {/* Adjustments Section */}
            {hasAdjustment ? (
                <Card className="border-border bg-card shadow-xs rounded-xl">
                    <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-semibold flex items-center gap-2 text-foreground">
                            <Info className="h-4 w-4 text-muted-foreground" />
                            Invoice Adjustment
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <div className="space-y-1">
                            <span className="text-xs text-muted-foreground block">Amount</span>
                            <span className={`text-lg font-bold flex items-center gap-1 ${Number(invoice.adjustmentAmount) < 0 ? 'text-green-600' : Number(invoice.adjustmentAmount) > 0 ? 'text-amber-600' : 'text-foreground'}`}>
                                {Number(invoice.adjustmentAmount) < 0 ? "-" : Number(invoice.adjustmentAmount) > 0 ? "+" : ""}
                                <CurrencySymbol symbol={currencySymbol} />
                                {Math.abs(Number(invoice.adjustmentAmount || 0)).toFixed(2)}
                            </span>
                        </div>
                        {invoice.adjustmentNote && (
                            <div className="space-y-1">
                                <span className="text-xs text-muted-foreground block">Note</span>
                                <span className="text-sm text-muted-foreground block break-words leading-normal">
                                    {invoice.adjustmentNote}
                                </span>
                            </div>
                        )}
                    </CardContent>
                </Card>
            ) : (
                <Card className="border-border bg-card shadow-xs rounded-xl opacity-50">
                    <CardContent className="p-6 flex items-center justify-center h-full text-muted-foreground text-sm italic">
                        No adjustments applied.
                    </CardContent>
                </Card>
            )}

            {/* Signed Timesheet Section */}
            {hasAttachment ? (
                <Card className="border-border bg-card shadow-xs rounded-xl">
                    <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-semibold flex items-center gap-2 text-foreground">
                            <FileCheck className="h-4 w-4 text-muted-foreground" />
                            Timesheet Attachments{attachments.length > 1 ? ` (${attachments.length})` : ""}
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        {attachments.length === 0 && invoice.isSignedTimesheet ? (
                            <div className="flex items-center gap-2">
                                <div className="h-2 w-2 rounded-full bg-green-500" />
                                <span className="text-xs text-muted-foreground">Signed and verified by client</span>
                            </div>
                        ) : null}
                        {attachments.map((a, idx) => (
                            <div key={a.id ?? `${idx}-${a.filePath}`} className={`space-y-1.5 ${idx > 0 ? "pt-3 border-t" : ""}`}>
                                <a
                                    href={a.filePath}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-primary hover:underline text-sm font-medium max-w-full"
                                >
                                    <Paperclip className="h-3.5 w-3.5 shrink-0" />
                                    <span className="truncate">{a.fileName || a.filePath?.split("/").pop() || "View file"}</span>
                                    <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                                </a>
                                <div className="flex items-center gap-2">
                                    <div className={`h-2 w-2 rounded-full ${a.isSignedTimesheet ? 'bg-green-500' : 'bg-muted-foreground/30'}`} />
                                    <span className="text-xs text-muted-foreground">
                                        {a.isSignedTimesheet
                                            ? `Signed timesheet${a.signatureDate ? ` · signed ${format(new Date(a.signatureDate), "MMM d, yyyy")}` : ""}`
                                            : "Not marked as signed"}
                                    </span>
                                </div>
                            </div>
                        ))}
                    </CardContent>
                </Card>
            ) : (
                <Card className="border-border bg-card shadow-xs rounded-xl opacity-50">
                    <CardContent className="p-6 flex items-center justify-center h-full text-muted-foreground text-sm italic">
                        No signed timesheet attached.
                    </CardContent>
                </Card>
            )}
            </div>

            {invoice.notes && (
                <Card className="border-border bg-card shadow-xs rounded-xl">
                    <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-semibold flex items-center gap-2 text-foreground">
                            <Info className="h-4 w-4 text-muted-foreground" />
                            Internal Notes
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <p className="text-sm text-muted-foreground whitespace-pre-line leading-relaxed">
                            {invoice.notes}
                        </p>
                    </CardContent>
                </Card>
            )}
        </div>
    );
}
