import { describe, it, expect } from "vitest";
import { escapeLike } from "./sql-like";

describe("escapeLike", () => {
    it("escapes %, _ and backslash", () => {
        expect(escapeLike("50%")).toBe("50\\%");
        expect(escapeLike("A_B")).toBe("A\\_B");
        expect(escapeLike("a\\b")).toBe("a\\\\b");
    });
    it("leaves ordinary text untouched (existing searches behave the same)", () => {
        for (const t of ["ACME Rentals", "EXC-001", "o'neil", "عميل", "a.b-c"]) expect(escapeLike(t)).toBe(t);
    });
    it("handles null/undefined/numbers", () => {
        expect(escapeLike(null)).toBe("");
        expect(escapeLike(12)).toBe("12");
    });
});
