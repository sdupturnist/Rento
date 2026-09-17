"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Loader2, ExternalLink, Paperclip, MapPin } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/app/Components/ui/dialog";
import { Button } from "@/app/Components/ui/button";
import { Badge } from "@/app/Components/ui/badge";
import { StatusBadge } from "@/app/Components/common/StatusBadge";

/**
 * Read-only quick-look at a Project, opened from anywhere a Project is
 * referenced (e.g. Assignments/Daily Time Logs/Timesheets/Invoices lists)
 * without navigating away. Fetches the same `/api/projects/[id]` the full
 * detail page uses, but only once the dialog is actually open. Includes the
 * LPO reference (number + attachment) alongside the usual overview fields.
 */
export function ProjectQuickViewDialog({ projectId, open, onOpenChange }) {
    const { data: project, isLoading, isError } = useQuery({
        queryKey: ["project-quick-view", projectId],
        queryFn: async () => {
            const res = await fetch(`/api/projects/${projectId}`);
            if (!res.ok) throw new Error("Failed to load project");
            return res.json();
        },
        enabled: open && !!projectId,
    });

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-lg max-h-[90vh] flex flex-col">
                <DialogHeader>
                    <DialogTitle>{project?.name || "Project"}</DialogTitle>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto pr-1 space-y-5">
                    {isLoading && (
                        <div className="flex items-center justify-center py-10 text-muted-foreground">
                            <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
                        </div>
                    )}
                    {isError && (
                        <p className="text-sm text-red-600 py-6 text-center">Could not load this project.</p>
                    )}
                    {project && !isLoading && (
                        <>
                            <div className="flex items-center justify-between">
                                <span className="font-mono text-xs bg-muted px-2 py-1 rounded-md">{project.projectCode || "-"}</span>
                                {project.status && <StatusBadge status={project.status} />}
                            </div>

                            <div className="grid grid-cols-2 gap-3 text-sm">
                                <div>
                                    <div className="text-xs text-muted-foreground">Customer</div>
                                    <div className="font-medium">{project.customer?.companyName || "-"}</div>
                                </div>
                                <div>
                                    <div className="text-xs text-muted-foreground">Billing Cycle</div>
                                    <div className="font-medium"><Badge variant="outline">{project.billingCycle}</Badge></div>
                                </div>
                                <div className="col-span-2">
                                    <div className="text-xs text-muted-foreground">Location</div>
                                    <div className="font-medium">
                                        {project.location ? (
                                            <span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5 text-muted-foreground" />{project.location}</span>
                                        ) : "-"}
                                    </div>
                                </div>
                            </div>

                            {project.description && (
                                <div>
                                    <div className="text-xs text-muted-foreground mb-1">Description</div>
                                    <p className="text-sm whitespace-pre-wrap">{project.description}</p>
                                </div>
                            )}

                            <div className="rounded-lg border border-border p-3">
                                <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">LPO Reference</div>
                                <div className="grid grid-cols-2 gap-3 text-sm">
                                    <div>
                                        <div className="text-xs text-muted-foreground">LPO Number</div>
                                        <div className="font-medium">{project.lpoNumber || "—"}</div>
                                    </div>
                                    <div>
                                        <div className="text-xs text-muted-foreground mb-1">LPO Document</div>
                                        {project.lpoAttachmentPath ? (
                                            <a href={project.lpoAttachmentPath} target="_blank" rel="noopener noreferrer"
                                               className="inline-flex items-center gap-1.5 text-xs border rounded-md px-2 py-1 hover:bg-muted/50 transition-colors">
                                                <Paperclip className="h-3.5 w-3.5 text-muted-foreground" />
                                                <span className="text-primary font-medium truncate max-w-[140px]">
                                                    {project.lpoAttachmentName || project.lpoAttachmentPath.split("/").pop()}
                                                </span>
                                            </a>
                                        ) : <span className="font-medium">—</span>}
                                    </div>
                                </div>
                            </div>
                        </>
                    )}
                </div>

                <DialogFooter>
                    {project && (
                        <Button variant="outline" asChild>
                            <Link href={`/projects/${project.id}`} onClick={() => onOpenChange(false)}>
                                <ExternalLink className="h-4 w-4 mr-2" /> View Full Project
                            </Link>
                        </Button>
                    )}
                    <Button onClick={() => onOpenChange(false)}>Close</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
