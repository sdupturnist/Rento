import { describe, it, expect } from "vitest";
import { parsePaging } from "./paging";

const sp = (q) => new URLSearchParams(q);

describe("parsePaging", () => {
    it("matches the old inline parsing for normal input", () => {
        expect(parsePaging(sp("page=3&perPage=20"))).toEqual({ page: 3, perPage: 20, offset: 40 });
        expect(parsePaging(sp(""))).toEqual({ page: 1, perPage: 50, offset: 0 });
        expect(parsePaging(sp(""), { defaultPerPage: 10 })).toEqual({ page: 1, perPage: 10, offset: 0 });
        expect(parsePaging(sp("page=2&perPage=1000"))).toEqual({ page: 2, perPage: 1000, offset: 1000 }); // dropdown callers
    });
    it("never yields a negative offset or an unbounded page size", () => {
        expect(parsePaging(sp("page=-4&perPage=-2"))).toEqual({ page: 1, perPage: 1, offset: 0 });
        expect(parsePaging(sp("page=0&perPage=0"))).toEqual({ page: 1, perPage: 50, offset: 0 });
        expect(parsePaging(sp("page=abc&perPage=xyz"))).toEqual({ page: 1, perPage: 50, offset: 0 });
        expect(parsePaging(sp("perPage=99999999")).perPage).toBe(1000);
    });
});
