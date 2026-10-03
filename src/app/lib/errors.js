// Marks a deliberate, user-facing business-rule error (e.g. double booking, quantity
// exceeded, invalid state transition) so route handlers can surface its real message
// and status code instead of collapsing it into a generic 500.
export class AppError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.name = "AppError";
        this.status = status;
    }
}

// Message that is safe to show a browser for a caught error. Only deliberate AppErrors carry
// user-facing text; everything else (raw MySQL "Cannot add or update a child row...", SMTP /
// transport details, stack-ish messages) is replaced with `fallback` so internals don't leak.
// Callers must still console.error the real error server-side.
export function publicErrorMessage(error, fallback) {
    return error instanceof AppError && error.message ? error.message : fallback;
}
