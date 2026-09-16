import { Badge } from "@/app/Components/ui/badge";
import { cn } from "@/app/lib/utils";

const STATUS_STYLES = {
    DRAFT: "bg-muted text-muted-foreground border-border [&>span]:bg-muted-foreground/60",
    EXPORTED: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/15 dark:text-violet-400 dark:border-violet-500/25 [&>span]:bg-violet-500",
    SENT: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-400 dark:border-blue-500/25 [&>span]:bg-blue-500",
    ACCEPTED: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/25 [&>span]:bg-emerald-500",
    REJECTED: "bg-red-50 text-red-700 border-red-200 dark:bg-red-500/15 dark:text-red-400 dark:border-red-500/25 [&>span]:bg-red-500",
    SUPERSEDED: "bg-muted text-muted-foreground border-border [&>span]:bg-muted-foreground/60",
    EXPIRED: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-400 dark:border-amber-500/25 [&>span]:bg-amber-500",
};

/**
 * Renders a quote's EXPIRED status (derived server-side, see
 * deriveEffectiveStatus in quote-helpers.js) alongside its real stored status —
 * pass `quote.effectiveStatus` here, not `quote.status`, so an expired DRAFT/SENT
 * quote reads as Expired rather than silently still showing Draft/Sent.
 */
export function QuoteStatusBadge({ status }) {
    const className = STATUS_STYLES[status] || STATUS_STYLES.DRAFT;
    return (
        <Badge variant="outline" className={cn("font-medium gap-1.5", className)}>
            <span className="size-1.5 rounded-full" />
            {status === "SUPERSEDED" ? "Superseded" : status?.charAt(0) + status?.slice(1).toLowerCase()}
        </Badge>
    );
}
