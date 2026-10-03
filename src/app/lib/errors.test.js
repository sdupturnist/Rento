import { describe, it, expect } from "vitest";
import { AppError, publicErrorMessage } from "./errors";

describe("publicErrorMessage", () => {
    it("exposes the message of a deliberate AppError", () => {
        expect(publicErrorMessage(new AppError("Vehicle double booked", 409), "Failed")).toBe("Vehicle double booked");
    });
    it("hides raw MySQL error text behind the generic fallback", () => {
        const sqlErr = Object.assign(new Error("Cannot add or update a child row: a foreign key constraint fails (`rento`.`invoices`, CONSTRAINT `Invoice_customerId_fkey`)"), { code: "ER_NO_REFERENCED_ROW_2", errno: 1452, sqlMessage: "secret" });
        expect(publicErrorMessage(sqlErr, "Failed to create invoice")).toBe("Failed to create invoice");
    });
    it("hides SMTP / transport errors and non-Error throws", () => {
        expect(publicErrorMessage(Object.assign(new Error("Invalid login: 535 5.7.8"), { code: "EAUTH" }), "Failed to send invoice")).toBe("Failed to send invoice");
        expect(publicErrorMessage("boom", "Generic")).toBe("Generic");
        expect(publicErrorMessage(undefined, "Generic")).toBe("Generic");
    });
    it("falls back when an AppError has an empty message", () => {
        expect(publicErrorMessage(new AppError("", 400), "Generic")).toBe("Generic");
    });
});
