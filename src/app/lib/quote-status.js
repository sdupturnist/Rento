/**
 * Quote status rules shared by the quote API routes (and the UI's button gating).
 * SUPERSEDED is only ever set by /revise; ACCEPTED is a binding commitment — neither can be
 * edited, re-statused or deleted (create a revision instead).
 */
export const QUOTE_LOCKED_STATUSES = ["ACCEPTED", "SUPERSEDED"];

export const QUOTE_STATUS_TRANSITIONS = {
    DRAFT: ["EXPORTED", "SENT", "ACCEPTED", "REJECTED"],
    EXPORTED: ["DRAFT", "SENT", "ACCEPTED", "REJECTED"],
    SENT: ["ACCEPTED", "REJECTED"],
    REJECTED: ["DRAFT"],
    ACCEPTED: [],
    SUPERSEDED: [],
};

export function canDeleteQuoteStatus(status) {
    return !QUOTE_LOCKED_STATUSES.includes(status);
}

/** Setting a quote to the status it already has is an idempotent no-op, except for locked ones. */
export function canTransitionQuoteStatus(from, to) {
    if (from === to) return !QUOTE_LOCKED_STATUSES.includes(from);
    return (QUOTE_STATUS_TRANSITIONS[from] || []).includes(to);
}

export function quoteDeleteBlockedMessage(status) {
    if (status === "ACCEPTED") return "An accepted quote can't be deleted — accepted quotes are binding commitments.";
    if (status === "SUPERSEDED") return "A superseded quote can't be deleted — it is part of the revision history.";
    return null;
}
