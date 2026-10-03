import { describe, it, expect } from "vitest";
import { z } from "zod";
import { zodErrorBody, humanizeFieldPath } from "./zod-response";

describe("zodErrorBody", () => {
    const schema = z.object({ baseRentAmount: z.number().min(0), contacts: z.array(z.object({ name: z.string().min(1) })).optional() });

    it("includes issues (zod 4 has no .errors) and names the field in the message", () => {
        let err;
        try { schema.parse({ baseRentAmount: -1 }); } catch (e) { err = e; }
        expect(err.errors).toBeUndefined(); // documents why `error.errors` was a bug
        const body = zodErrorBody(err, "Validation failed");
        expect(body.errors.length).toBe(1);
        expect(body.errors[0].path).toEqual(["baseRentAmount"]);
        expect(body.message).toMatch(/^Validation failed: Base rent amount - /);
    });

    it("names array rows and counts extra problems", () => {
        let err;
        try { schema.parse({ baseRentAmount: "x", contacts: [{ name: "" }] }); } catch (e) { err = e; }
        const body = zodErrorBody(err, "Invalid input");
        expect(body.message).toContain("(+1 more)");
        expect(humanizeFieldPath(["contacts", 1, "name"])).toBe("Contacts #2 name");
    });

    it("falls back to the plain label with no issues", () => {
        expect(zodErrorBody({}, "Validation error")).toEqual({ message: "Validation error", errors: [] });
    });
});
