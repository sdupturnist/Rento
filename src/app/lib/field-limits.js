import { z } from "zod";

/**
 * Server-side size limits that mirror the database columns (db_scripts/rento_baseline.sql), so an
 * over-long / over-large value is rejected with a field-level 400 instead of a MySQL "Data too
 * long" / "Out of range" error surfacing as a generic 500. Every limit equals (or is safely under)
 * what the column can hold, so any value that exists in the database today still passes.
 */
export const LEN = {
    varchar: 191,        // default varchar(191) columns (names, addresses, emails, codes ...)
    countryCode: 10,     // phoneCountryCode varchar(10)
    trn: 255,            // customers.trn varchar(255)
    lpoNumber: 100,      // projects.lpoNumber varchar(100)
    lpoAttachmentPath: 500,
    lpoAttachmentName: 255,
    materialName: 255,   // materials.name varchar(255)
    longText: 16000,     // TEXT columns (65535 bytes) even at 4 bytes per character
};

/** DECIMAL(10,2) ceiling. */
export const MAX_MONEY = 99999999.99;
/** INT (signed) ceiling. */
export const MAX_INT = 2147483647;

const chars = (s) => [...String(s)].length; // MySQL counts characters, not UTF-16 units

/** string no longer than `max` characters; chain .optional()/.nullable() as usual. */
export const maxText = (max, label) =>
    z.string().refine((s) => chars(s) <= max, { message: `${label ? `${label} ` : ""}must be at most ${max} characters` });

/** non-empty string no longer than `max`. */
export const requiredText = (max, label) =>
    z.string().min(1, `${label || "Value"} is required`).refine((s) => chars(s) <= max, { message: `${label ? `${label} ` : ""}must be at most ${max} characters` });

/** number between 0 and the DECIMAL(10,2) ceiling. */
export const moneyNumber = (label = "Amount") =>
    z.number().min(0, `${label} cannot be negative`).max(MAX_MONEY, `${label} must be at most ${MAX_MONEY}`);

const toTime = (v) => (v === undefined || v === null || v === "" ? null : new Date(v).getTime());

/**
 * Shared date-range check for plain (non-zod) routes. `end` may be empty (open-ended). Same-day is
 * allowed. Returns an error string or null.
 */
export function dateRangeError(start, end, { startLabel = "Start date", endLabel = "End date" } = {}) {
    const s = toTime(start);
    const e = toTime(end);
    if (s !== null && Number.isNaN(s)) return `${startLabel} is not a valid date`;
    if (e !== null && Number.isNaN(e)) return `${endLabel} is not a valid date`;
    // compared by calendar day so a same-day end (e.g. date-only vs a start with a time) is never rejected
    if (s !== null && e !== null && Math.floor(e / 86400000) < Math.floor(s / 86400000)) return `${endLabel} cannot be before ${startLabel.toLowerCase()}`;
    return null;
}

/** Field-level checks for maintenance create/update bodies (only fields that were sent). */
export function maintenanceInputError({ description, startDate, endDate, amount } = {}) {
    const range = dateRangeError(startDate, endDate);
    if (range) return range;
    if (typeof description === "string" && chars(description) > LEN.longText) return `Description must be at most ${LEN.longText} characters`;
    if (amount !== undefined && amount !== null && amount !== "") {
        const n = Number(amount);
        if (Number.isFinite(n) && n > MAX_MONEY) return `Amount must be at most ${MAX_MONEY}`;
    }
    return null;
}

/** Field-level checks for expense create/update bodies (only fields that were sent). */
export function expenseInputError({ amount, description, attachmentUrl } = {}) {
    if (amount !== undefined && amount !== null && amount !== "") {
        const n = Number(amount);
        if (Number.isFinite(n) && n > MAX_MONEY) return `Amount must be at most ${MAX_MONEY}`;
    }
    if (typeof description === "string" && chars(description) > LEN.longText) return `Description must be at most ${LEN.longText} characters`;
    if (typeof attachmentUrl === "string" && chars(attachmentUrl) > LEN.varchar) return `Attachment URL must be at most ${LEN.varchar} characters`;
    return null;
}

/**
 * True only when `end` falls on an earlier calendar day than `start`. Same-day (and time-of-day
 * differences within a day) are allowed, and anything not a valid Date is ignored (other
 * validators report that), so this can only reject a genuinely reversed range.
 */
export function endsBeforeStartDay(start, end) {
    const s = start instanceof Date ? start.getTime() : NaN;
    const e = end instanceof Date ? end.getTime() : NaN;
    if (Number.isNaN(s) || Number.isNaN(e)) return false;
    return Math.floor(e / 86400000) < Math.floor(s / 86400000);
}
