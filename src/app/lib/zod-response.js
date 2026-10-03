/**
 * Build the JSON body for a 400 response from a ZodError.
 *
 * zod 4 exposes `issues` (the old `.errors` getter no longer exists, so `errors: error.errors`
 * silently serialised to nothing and the client only ever saw "Validation failed"). The body keeps
 * the `{ message, errors }` shape the forms already read; `message` now names the offending field
 * (e.g. "Validation failed: Base rent amount - Too small: expected number to be >=0") so even a
 * generic `toast.error(err.message)` tells the user which field to fix.
 */
export function humanizeFieldPath(path = []) {
    const parts = path.filter((p) => typeof p === "string" || typeof p === "number");
    if (!parts.length) return "";
    // rows inside arrays: "contacts 2 email" -> "contacts #2 email"
    const base = parts
        .map((p) => (typeof p === "number" ? `#${p + 1}` : String(p).replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase()))
        .join(" ");
    return base.charAt(0).toUpperCase() + base.slice(1);
}

export function zodIssueMessage(issue) {
    const field = humanizeFieldPath(issue?.path);
    const msg = issue?.message || "Invalid value";
    return field ? `${field} - ${msg}` : msg;
}

export function zodErrorBody(error, fallback = "Validation error") {
    const issues = error?.issues || [];
    const first = issues[0];
    const message = first ? `${fallback}: ${zodIssueMessage(first)}${issues.length > 1 ? ` (+${issues.length - 1} more)` : ""}` : fallback;
    return { message, errors: issues };
}
