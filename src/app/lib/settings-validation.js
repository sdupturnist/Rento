import { z } from "zod";

/**
 * Shared (server + client) validation for the Settings pages.
 * Rules: code prefix 1-10 chars [A-Za-z0-9_-], padding 1-10, starting number a positive integer,
 * VAT 0-100, multipliers 1-10, hours > 0 and <= 24, real booleans only (string "false" is false).
 */

export const LIMITS = {
    prefixMax: 10,
    paddingMin: 1,
    paddingMax: 10,
    startingMin: 1,
    startingMax: 999999999,
    vatMax: 100,
    multiplierMin: 1,
    multiplierMax: 10,
    hoursMax: 24,
    dueDaysMax: 365,
    validityDaysMax: 365,
    thresholdMax: 365,
};

const PREFIX_RE = /^[A-Za-z0-9_-]{1,10}$/;

/** Accepts true/false, 1/0 and the strings "true"/"false"/"1"/"0" only. Anything else is rejected (no truthy coercion). */
export const strictBool = z.preprocess((v) => {
    if (typeof v === "string") {
        const s = v.trim().toLowerCase();
        if (s === "true" || s === "1") return true;
        if (s === "false" || s === "0") return false;
    }
    if (v === 1) return true;
    if (v === 0) return false;
    return v;
}, z.boolean({ error: (iss) => (iss.input === undefined ? "Required" : "Must be true or false") }));

/** Empty / null / NaN-ish input becomes `undefined` so the "is required" / "must be a number" message shows (never 0). */
const toNumber = (v) => {
    if (v === "" || v === null || v === undefined || typeof v === "boolean") return undefined;
    if (typeof v === "string") {
        const t = v.trim();
        return t === "" ? undefined : Number(t);
    }
    return v;
};

export const numberField = (label, { min, max, int = false, gtZero = false, optional = false } = {}) => {
    let s = z.number({ error: (iss) => (iss.input === undefined ? `${label} is required` : `${label} must be a number`) });
    if (int) s = s.int(`${label} must be a whole number`);
    if (gtZero) s = s.gt(0, `${label} must be greater than 0`);
    if (min !== undefined) s = s.min(min, `${label} must be at least ${min}`);
    if (max !== undefined) s = s.max(max, `${label} must be at most ${max}`);
    return z.preprocess(toNumber, optional ? s.optional() : s);
};

export const prefixField = (label = "Prefix") =>
    z.string({ error: (iss) => (iss.input === undefined ? `${label} is required` : `${label} must be text`) })
        .trim()
        .regex(PREFIX_RE, `${label} must be 1-${LIMITS.prefixMax} characters: letters, numbers, - or _`);

export const startingNumberField = (label = "Starting number") =>
    numberField(label, { min: LIMITS.startingMin, max: LIMITS.startingMax, int: true });

export const paddingField = (label = "Padding") =>
    numberField(label, { min: LIMITS.paddingMin, max: LIMITS.paddingMax, int: true });

const optBool = (def) => z.preprocess((v) => (v === undefined || v === null ? def : v), strictBool);

const codeFields = { codePrefix: prefixField(), startingNumber: startingNumberField(), numberPadding: paddingField() };

export const invoiceSettingsSchema = z.object({
    ...codeFields,
    defaultDueDays: numberField("Default due days", { min: 0, max: LIMITS.dueDaysMax, int: true }),
    showTimesheetReference: optBool(true),
    lockTimesheetOnCreate: optBool(true),
    defaultShowOperatorInPdf: optBool(false),
    defaultGroupDetourInPdf: optBool(false),
});

export const timesheetSettingsSchema = z.object({
    ...codeFields,
    allowRegenerationBeforeInvoice: optBool(true),
    lockTimesheetAfterInvoice: optBool(true),
    hideCompletedAssignments: optBool(false),
    defaultIncludeVehicleDetailsInPdf: optBool(false),
    defaultIncludeOperatorInPdf: optBool(false),
    defaultIncludeShiftTimeInPdf: optBool(true),
    defaultIncludeBilledHoursInPdf: optBool(false),
});

export const quoteSettingsSchema = z.object({
    ...codeFields,
    defaultValidityDays: numberField("Default validity days", { min: 1, max: LIMITS.validityDaysMax, int: true }),
    defaultTerms: z.string().max(10000, "Terms must be at most 10000 characters").nullable().optional(),
    defaultShowOperatorInPdf: optBool(false),
    defaultGroupDetourInPdf: optBool(false),
    defaultShowInDaysInPdf: optBool(false),
    defaultShowNarrationInPdf: optBool(true),
});

export const expenseSettingsSchema = z.object({ ...codeFields });

export const customerRulesSchema = z.object({
    prefix: prefixField(),
    startingNumber: startingNumberField(),
    padding: paddingField(),
});

export const assignmentCodeFields = {
    codePrefix: prefixField(),
    codeStartingNumber: startingNumberField(),
    codePadding: paddingField(),
};

/** Company billing fields (all optional: the company route only saves what was sent). */
export const companyBillingFields = {
    fullDayHours: numberField("Standard full day hours", { max: LIMITS.hoursMax, gtZero: true, optional: true }),
    overtimeStartsAfter: numberField("Overtime starts after", { max: LIMITS.hoursMax, gtZero: true, optional: true }),
    overtimeMultiplier: numberField("Overtime multiplier", { min: LIMITS.multiplierMin, max: LIMITS.multiplierMax, optional: true }),
    holidayMultiplier: numberField("Holiday multiplier", { min: LIMITS.multiplierMin, max: LIMITS.multiplierMax, optional: true }),
    weekendMultiplier: numberField("Weekend multiplier", { min: LIMITS.multiplierMin, max: LIMITS.multiplierMax, optional: true }),
    monthlyRateBasis: z.enum(["FIXED_30", "CALENDAR_MONTH"], { error: "Monthly rate basis must be FIXED_30 or CALENDAR_MONTH" }).optional(),
    enableVat: strictBool.nullish().transform((v) => v ?? undefined),
    vatPercentage: numberField("VAT percentage", { min: 0, max: LIMITS.vatMax, optional: true }),
};

export const thresholdArray = z.array(
    z.number({ error: "Thresholds must be numbers" }).int("Thresholds must be whole days").min(0, "Thresholds cannot be negative").max(LIMITS.thresholdMax, `Thresholds must be at most ${LIMITS.thresholdMax} days`)
).max(20, "Too many thresholds");

export const sendTimeField = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Send time must be HH:MM (24-hour)");

/** zod issues -> { "field.path": "first message" } for inline form errors. */
export function issuesToFieldErrors(issues = []) {
    const out = {};
    for (const i of issues) {
        const k = (i.path || []).join(".") || "_form";
        if (!out[k]) out[k] = i.message;
    }
    return out;
}

/** One-line summary of the first problem, for toasts / API `message`. */
export function firstIssueMessage(issues = [], fallback = "Validation error") {
    return issues[0]?.message || fallback;
}
