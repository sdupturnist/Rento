"use client";
import { Button } from "@/app/Components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/app/Components/ui/alert-dialog";
import { Download, Trash2, CopyPlus, CheckCircle2, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useState } from "react";
import { PermissionGate } from "@/app/Components/auth/PermissionGate";
import { generateQuotePDF } from "@/app/lib/quote-pdf";
import { canDeleteQuoteStatus } from "@/app/lib/quote-status";

export function QuoteActions({ quote, companySettings, branding, showOperator, groupDetour, showInDays, showNarration }) {
    const router = useRouter();
    const [downloading, setDownloading] = useState(false);
    const [updatingStatus, setUpdatingStatus] = useState(false);
    const [showDelete, setShowDelete] = useState(false);
    const quoteId = quote.id;

    const handleDownload = async () => {
        setDownloading(true);
        try {
            await generateQuotePDF(quote, companySettings, branding, { showOperator, groupDetour, showInDays, showNarration });
            toast.success("Quote PDF downloaded successfully");
            // Mirrors TimesheetDetail.jsx's export-on-download pattern: a still-DRAFT
            // quote flips to EXPORTED the first time its PDF is downloaded. Only from
            // DRAFT — downloading again after it's been Sent/Accepted/Rejected/Superseded
            // doesn't change anything, those are all stronger signal than "downloaded".
            if (quote.status === "DRAFT") {
                await fetch(`/api/quotes/${quoteId}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "update-status", status: "EXPORTED" }),
                });
                router.refresh();
            }
        } catch (e) {
            console.error(e);
            toast.error("Failed to generate PDF");
        } finally {
            setDownloading(false);
        }
    };

    const handleDelete = async () => {
        try {
            const response = await fetch(`/api/quotes/${quoteId}`, { method: "DELETE" });
            if (response.ok) {
                toast.success("Quote deleted");
                router.refresh();
                router.push("/quotes");
            } else {
                const error = await response.json();
                toast.error(error.error || "Failed to delete quote");
            }
        } catch (error) {
            console.error(error);
            toast.error("Failed to delete quote");
        } finally {
            setShowDelete(false);
        }
    };

    const handleStatusChange = async (status) => {
        setUpdatingStatus(true);
        try {
            const response = await fetch(`/api/quotes/${quoteId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "update-status", status }),
            });
            if (response.ok) {
                toast.success(`Quote marked as ${status.toLowerCase()}`);
                router.refresh();
            } else {
                const error = await response.json();
                toast.error(error.error || "Failed to update status");
            }
        } catch (error) {
            console.error(error);
            toast.error("Failed to update status");
        } finally {
            setUpdatingStatus(false);
        }
    };

    const canMarkStatus = quote.isCurrent && ["DRAFT", "EXPORTED", "SENT"].includes(quote.status);
    const canRevise = quote.isCurrent && quote.status !== "SUPERSEDED";

    return (<>
        <Button variant="outline" onClick={handleDownload} disabled={downloading} className="gap-2">
            <Download className={`h-4 w-4 ${downloading ? 'animate-pulse' : ''}`} />
            {downloading ? "Generating..." : "Download PDF"}
        </Button>

        {canMarkStatus && (
            <PermissionGate module="Quotes" action="Edit">
                <Button variant="outline" onClick={() => handleStatusChange("ACCEPTED")} disabled={updatingStatus} className="gap-2 text-green-700 border-green-300 dark:border-green-500/30 hover:bg-green-50 dark:hover:bg-green-500/15">
                    <CheckCircle2 className="h-4 w-4" /> Accept
                </Button>
                <Button variant="outline" onClick={() => handleStatusChange("REJECTED")} disabled={updatingStatus} className="gap-2 text-red-600 border-red-300 dark:border-red-500/30 hover:bg-red-50 dark:hover:bg-red-500/15">
                    <XCircle className="h-4 w-4" /> Reject
                </Button>
            </PermissionGate>
        )}

        {canRevise && (
            <PermissionGate module="Quotes" action="Edit">
                <Button asChild variant="outline" className="gap-2">
                    <Link href={`/quotes/${quoteId}/edit?revise=1`}>
                        <CopyPlus className="h-4 w-4" /> Revise
                    </Link>
                </Button>
            </PermissionGate>
        )}

        {/* Accepted quotes are binding and superseded ones are revision history: neither can be deleted (the API enforces it too). */}
        {canDeleteQuoteStatus(quote.status) && (
        <PermissionGate module="Quotes" action="Delete">
            <Button variant="destructive" onClick={() => setShowDelete(true)} className="gap-2">
                <Trash2 className="h-4 w-4" /> Delete
            </Button>
        </PermissionGate>
        )}

        <AlertDialog open={showDelete} onOpenChange={setShowDelete}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>Delete Quote?</AlertDialogTitle>
                    <AlertDialogDescription>
                        This will permanently delete this quote revision. This action cannot be undone.
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={handleDelete} className="bg-red-600 hover:bg-red-700">
                        Delete Permanently
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    </>);
}
