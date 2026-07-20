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
