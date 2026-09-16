import { Badge } from "@/app/Components/ui/badge";

const STATUS_STYLES = {
    DRAFT: "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-muted-foreground",
    EXPORTED: "border-violet-500 text-violet-700 dark:text-violet-400",
    SENT: "border-blue-500 text-blue-700 dark:text-blue-400",
    ACCEPTED: "border-green-600 text-green-700 dark:text-green-400",
    REJECTED: "border-red-500 text-red-600 dark:text-red-400",
    SUPERSEDED: "border-slate-300 text-muted-foreground dark:border-slate-700 dark:text-muted-foreground",
    EXPIRED: "border-amber-500 text-amber-700 dark:text-amber-400",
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
        <Badge variant="outline" className={className}>
            {status === "SUPERSEDED" ? "Superseded" : status?.charAt(0) + status?.slice(1).toLowerCase()}
        </Badge>
    );
}
