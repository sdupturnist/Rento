"use client";
import { Badge } from "@/app/Components/ui/badge";
import { cn, formatLabel } from "@/app/lib/utils";

const STATUS_CLASSES = {
    ACTIVE:               "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/25 [&>span]:bg-emerald-500",
    CONFIRMED:            "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/25 [&>span]:bg-emerald-500",
    INACTIVE:             "bg-muted text-muted-foreground border-border [&>span]:bg-muted-foreground/60",
    DRAFT:                "bg-muted text-muted-foreground border-border [&>span]:bg-muted-foreground/60",
    COMPLETED:            "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-400 dark:border-blue-500/25 [&>span]:bg-blue-500",
    CANCELLED:            "bg-red-50 text-red-700 border-red-200 dark:bg-red-500/15 dark:text-red-400 dark:border-red-500/25 [&>span]:bg-red-500",
    PAUSED:               "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/25 [&>span]:bg-amber-500",
    STOPPED:              "bg-red-50 text-red-700 border-red-200 dark:bg-red-500/15 dark:text-red-400 dark:border-red-500/25 [&>span]:bg-red-500",
    UNDER_MAINTENANCE:    "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-500/15 dark:text-orange-400 dark:border-orange-500/25 [&>span]:bg-orange-500",
    EXPIRED_REGISTRATION: "bg-red-50 text-red-700 border-red-200 dark:bg-red-500/15 dark:text-red-400 dark:border-red-500/25 [&>span]:bg-red-500",
    SCHEDULED:            "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-400 dark:border-blue-500/25 [&>span]:bg-blue-500",
    IN_PROGRESS:          "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/25 [&>span]:bg-amber-500",
    EXPORTED:             "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-400 dark:border-blue-500/25 [&>span]:bg-blue-500",
    INVOICED:             "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/25 [&>span]:bg-emerald-500",
    GENERATED:            "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-400 dark:border-blue-500/25 [&>span]:bg-blue-500",
    SENT:                 "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/15 dark:text-violet-400 dark:border-violet-500/25 [&>span]:bg-violet-500",
    PAID:                 "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/25 [&>span]:bg-emerald-500",
};

const DEFAULT_CLASSES = "bg-muted text-muted-foreground border-border [&>span]:bg-muted-foreground/60";

export function StatusBadge({ status, className }) {
    const classes = STATUS_CLASSES[status] ?? DEFAULT_CLASSES;
    return (
        <Badge variant="outline" className={cn("font-medium gap-1.5", classes, className)}>
            <span className="size-1.5 rounded-full" />
            {formatLabel(status)}
        </Badge>
    );
}
