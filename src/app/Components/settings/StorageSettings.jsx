"use client";

import { useEffect, useState } from "react";
import { Loader2, HardDrive, RefreshCw, Cloud, Server } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Button } from "@/app/Components/ui/button";
import { toast } from "sonner";

function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value >= 1024 * 1024 * 1024) return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(2)} MB`;
    if (value >= 1024) return `${(value / 1024).toFixed(2)} KB`;
    return `${value} B`;
}

export function StorageSettings() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [recalculating, setRecalculating] = useState(false);

    useEffect(() => {
        fetchUsage();
    }, []);

    async function fetchUsage() {
        try {
            const response = await fetch("/api/settings/storage");
            if (!response.ok) throw new Error("Failed");
            const json = await response.json();
            setData(json);
        } catch (error) {
            toast.error("Failed to load storage usage");
        } finally {
            setLoading(false);
        }
    }

    async function handleRecalculate() {
        setRecalculating(true);
        try {
            const response = await fetch("/api/settings/storage/recalculate", { method: "POST" });
            if (!response.ok) {
                const err = await response.json().catch(() => ({}));
                throw new Error(err.message || "Failed");
            }
            const json = await response.json();
            setData((prev) => ({ ...prev, ...json }));
            toast.success("Storage usage recalculated");
        } catch (error) {
            toast.error(error.message || "Failed to recalculate storage usage");
        } finally {
            setRecalculating(false);
        }
    }

    if (loading) {
        return (
            <div className="flex items-center justify-center py-12">
                <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
        );
    }

    const { driver, bucket, keyPrefix, bytesUsed, fileCount, maxStorageBytes, lastRecalculatedAt } = data || {};
    const hasLimit = maxStorageBytes !== null && maxStorageBytes !== undefined;
    const pct = hasLimit ? Math.min(100, ((Number(bytesUsed) || 0) / maxStorageBytes) * 100) : 0;
    const barColor = pct >= 90 ? "bg-red-500" : pct >= 70 ? "bg-amber-500" : "bg-blue-500";

    return (
        <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div>
                <h3 className="text-xl font-semibold mb-1 text-slate-900 dark:text-slate-100">Storage</h3>
                <p className="text-sm text-slate-500 max-w-2xl">
                    Attachment storage usage for this instance — vehicle/operator documents, invoice and expense
                    attachments, timesheet signatures, avatars, and branding assets.
                </p>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                        {driver === "s3" ? <Cloud className="w-4 h-4" /> : <Server className="w-4 h-4" />}
                        Backend: {driver === "s3" ? "Amazon S3" : "Local disk"}
                    </CardTitle>
                    {driver === "s3" && (
                        <CardDescription>
                            Bucket <code className="font-mono">{bucket || "—"}</code>
                            {keyPrefix ? (
                                <>
                                    {" "}
                                    · Folder <code className="font-mono">{keyPrefix}</code>
                                </>
                            ) : null}
                        </CardDescription>
                    )}
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="flex items-center gap-2 text-sm font-medium">
                        <HardDrive className="w-4 h-4 text-muted-foreground" />
                        {formatBytes(bytesUsed)} used
                        {hasLimit ? <> of {formatBytes(maxStorageBytes)}</> : <span className="text-muted-foreground">(no limit set)</span>}
                        <span className="text-muted-foreground">· {fileCount || 0} file{fileCount === 1 ? "" : "s"}</span>
                    </div>

                    {hasLimit && (
                        <div className="space-y-1">
                            <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
                            </div>
                            {pct >= 90 && (
                                <p className="text-xs text-red-600 dark:text-red-400">
                                    Storage is nearly full — new uploads will be rejected once the limit is reached.
                                </p>
                            )}
                        </div>
                    )}

                    <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                        <p className="text-xs text-muted-foreground">
                            {lastRecalculatedAt
                                ? `Last recalculated: ${new Date(lastRecalculatedAt).toLocaleString()}`
                                : "Never recalculated from storage — figures are tracked incrementally as files are uploaded/deleted."}
                        </p>
                        <Button variant="outline" size="sm" onClick={handleRecalculate} disabled={recalculating}>
                            {recalculating ? (
                                <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Scanning...</>
                            ) : (
                                <><RefreshCw className="w-4 h-4 mr-2" /> Recalculate</>
                            )}
                        </Button>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
