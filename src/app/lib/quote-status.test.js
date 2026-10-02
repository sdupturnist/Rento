import { describe, it, expect } from "vitest";
import { canDeleteQuoteStatus, canTransitionQuoteStatus, quoteDeleteBlockedMessage } from "./quote-status";

describe("quote status rules", () => {
    it("blocks delete for ACCEPTED and SUPERSEDED only", () => {
        expect(canDeleteQuoteStatus("ACCEPTED")).toBe(false);
        expect(canDeleteQuoteStatus("SUPERSEDED")).toBe(false);
        for (const s of ["DRAFT", "EXPORTED", "SENT", "REJECTED"]) expect(canDeleteQuoteStatus(s)).toBe(true);
        expect(quoteDeleteBlockedMessage("ACCEPTED")).toMatch(/accepted/i);
        expect(quoteDeleteBlockedMessage("SUPERSEDED")).toMatch(/superseded/i);
        expect(quoteDeleteBlockedMessage("DRAFT")).toBeNull();
    });
    it("allows the normal flow", () => {
        expect(canTransitionQuoteStatus("DRAFT", "EXPORTED")).toBe(true);
        expect(canTransitionQuoteStatus("DRAFT", "SENT")).toBe(true);
        expect(canTransitionQuoteStatus("SENT", "ACCEPTED")).toBe(true);
        expect(canTransitionQuoteStatus("SENT", "REJECTED")).toBe(true);
        expect(canTransitionQuoteStatus("REJECTED", "DRAFT")).toBe(true);
    });
    it("rejects nonsense", () => {
        expect(canTransitionQuoteStatus("ACCEPTED", "DRAFT")).toBe(false);
        expect(canTransitionQuoteStatus("ACCEPTED", "REJECTED")).toBe(false);
        expect(canTransitionQuoteStatus("SUPERSEDED", "ACCEPTED")).toBe(false);
        expect(canTransitionQuoteStatus("SENT", "DRAFT")).toBe(false);
        expect(canTransitionQuoteStatus("REJECTED", "ACCEPTED")).toBe(false);
        expect(canTransitionQuoteStatus("ACCEPTED", "ACCEPTED")).toBe(false);
    });
    it("treats a repeat of an open status as a no-op", () => {
        expect(canTransitionQuoteStatus("SENT", "SENT")).toBe(true);
    });
});
