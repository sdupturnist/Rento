import { describe, it, expect } from "vitest";
import {
    strictBool, invoiceSettingsSchema, timesheetSettingsSchema, quoteSettingsSchema, customerRulesSchema, expenseSettingsSchema,
    companyBillingFields, thresholdArray, sendTimeField, issuesToFieldErrors,
} from "./settings-validation";
import { z } from "zod";

const okInvoice = { codePrefix: "INV", startingNumber: 1, numberPadding: 5, defaultDueDays: 30 };
const msgs = (schema, data) => { const r = schema.safeParse(data); return r.success ? null : r.error.issues.map((i) => i.message); };

describe("strictBool", () => {
    it("maps string 'false' to false (not true)", () => {
        expect(strictBool.parse("false")).toBe(false);
        expect(strictBool.parse("true")).toBe(true);
        expect(strictBool.parse(0)).toBe(false);
        expect(strictBool.parse(1)).toBe(true);
    });
    it("rejects junk", () => {
        expect(strictBool.safeParse("maybe").success).toBe(false);
        expect(strictBool.safeParse(null).success).toBe(false);
    });
});

describe("code settings", () => {
    it("accepts valid data and defaults optional booleans", () => {
        const r = invoiceSettingsSchema.parse({ ...okInvoice, lockTimesheetOnCreate: 0 });
        expect(r.lockTimesheetOnCreate).toBe(false);
        expect(r.showTimesheetReference).toBe(true);
    });
    it("rejects empty / bad prefix, NaN-ish start, huge padding, negative due days", () => {
        expect(invoiceSettingsSchema.safeParse({ ...okInvoice, codePrefix: "" }).success).toBe(false);
        expect(invoiceSettingsSchema.safeParse({ ...okInvoice, codePrefix: "A B" }).success).toBe(false);
        expect(invoiceSettingsSchema.safeParse({ ...okInvoice, codePrefix: "ABCDEFGHIJK" }).success).toBe(false);
        expect(invoiceSettingsSchema.safeParse({ ...okInvoice, startingNumber: null }).success).toBe(false);
        expect(invoiceSettingsSchema.safeParse({ ...okInvoice, startingNumber: NaN }).success).toBe(false);
        expect(invoiceSettingsSchema.safeParse({ ...okInvoice, startingNumber: 0 }).success).toBe(false);
        expect(invoiceSettingsSchema.safeParse({ ...okInvoice, numberPadding: 11 }).success).toBe(false);
        expect(invoiceSettingsSchema.safeParse({ ...okInvoice, numberPadding: 1.5 }).success).toBe(false);
        expect(invoiceSettingsSchema.safeParse({ ...okInvoice, defaultDueDays: -1 }).success).toBe(false);
        expect(invoiceSettingsSchema.safeParse({ ...okInvoice, defaultDueDays: 366 }).success).toBe(false);
    });
    it("accepts numeric strings from form inputs but not empty strings", () => {
        expect(invoiceSettingsSchema.parse({ ...okInvoice, startingNumber: "12" }).startingNumber).toBe(12);
        expect(msgs(invoiceSettingsSchema, { ...okInvoice, startingNumber: "" })[0]).toMatch(/required/);
    });
    it("timesheet / expense / customer / quote schemas", () => {
        expect(timesheetSettingsSchema.parse({ codePrefix: "TS", startingNumber: 1, numberPadding: 5, allowRegenerationBeforeInvoice: "false" }).allowRegenerationBeforeInvoice).toBe(false);
        expect(expenseSettingsSchema.safeParse({ codePrefix: "", startingNumber: 1, numberPadding: 4 }).success).toBe(false);
        expect(customerRulesSchema.safeParse({ prefix: "CST", startingNumber: 1001, padding: 99 }).success).toBe(false);
        expect(quoteSettingsSchema.safeParse({ codePrefix: "QUO", startingNumber: 1, numberPadding: 5, defaultValidityDays: 0 }).success).toBe(false);
        expect(quoteSettingsSchema.parse({ codePrefix: "QUO", startingNumber: 1, numberPadding: 5, defaultValidityDays: 30 }).defaultShowNarrationInPdf).toBe(true);
    });
});

describe("company billing fields", () => {
    const schema = z.object(companyBillingFields);
    it("VAT and multiplier upper bounds", () => {
        expect(schema.safeParse({ vatPercentage: 100 }).success).toBe(true);
        expect(schema.safeParse({ vatPercentage: 100.5 }).success).toBe(false);
        expect(schema.safeParse({ vatPercentage: -1 }).success).toBe(false);
        expect(schema.safeParse({ overtimeMultiplier: 11 }).success).toBe(false);
        expect(schema.safeParse({ holidayMultiplier: 0.5 }).success).toBe(false);
        expect(schema.safeParse({ weekendMultiplier: 10 }).success).toBe(true);
    });
    it("zero hours rejected (consumers turn 0 into 8), > 24 rejected, undefined allowed", () => {
        expect(schema.safeParse({ fullDayHours: 0 }).success).toBe(false);
        expect(schema.safeParse({ fullDayHours: 25 }).success).toBe(false);
        expect(schema.safeParse({ overtimeStartsAfter: 0 }).success).toBe(false);
        expect(schema.safeParse({ fullDayHours: 8.5 }).success).toBe(true);
        expect(schema.safeParse({}).success).toBe(true);
    });
    it("string 'false' enableVat is false; empty vat string treated as missing (not 0)", () => {
        expect(schema.parse({ enableVat: "false" }).enableVat).toBe(false);
        expect(schema.parse({ vatPercentage: "" }).vatPercentage).toBeUndefined();
        expect(schema.safeParse({ vatPercentage: "abc" }).success).toBe(false);
    });
});

describe("notifications helpers + error mapping", () => {
    it("thresholds 0..365 ints", () => {
        expect(thresholdArray.safeParse([7, 14, 30]).success).toBe(true);
        expect(thresholdArray.safeParse([-1]).success).toBe(false);
        expect(thresholdArray.safeParse([400]).success).toBe(false);
    });
    it("send time HH:MM", () => {
        expect(sendTimeField.safeParse("08:00").success).toBe(true);
        expect(sendTimeField.safeParse("25:00").success).toBe(false);
    });
    it("issuesToFieldErrors keeps first message per field", () => {
        const r = invoiceSettingsSchema.safeParse({ ...okInvoice, codePrefix: "", numberPadding: 50 });
        const e = issuesToFieldErrors(r.error.issues);
        expect(Object.keys(e).sort()).toEqual(["codePrefix", "numberPadding"]);
    });
});
