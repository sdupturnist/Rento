import { describe, it, expect, vi } from "vitest";

vi.mock("@/app/lib/db", () => ({ dbTenant: vi.fn() }));

const { getLabourSettings, getLabourSettingsStrict } = await import("./labour-mode");

const runnerOf = (rows) => vi.fn().mockResolvedValue([rows]);
const failing = (err) => vi.fn().mockRejectedValue(err);

describe("getLabourSettingsStrict", () => {
    it("reads PERSON mode and the OT flag from the row", async () => {
        expect(await getLabourSettingsStrict(runnerOf([{ labourMode: "PERSON", labourOtEnabled: 1 }]))).toEqual({ labourMode: "PERSON", labourOtEnabled: true });
        expect(await getLabourSettingsStrict(runnerOf([{ labourMode: "PERSON", labourOtEnabled: 0 }]))).toEqual({ labourMode: "PERSON", labourOtEnabled: false });
    });

    it("a missing row means quantity mode with OT off (never defaults OT on)", async () => {
        expect(await getLabourSettingsStrict(runnerOf([]))).toEqual({ labourMode: "QUANTITY", labourOtEnabled: false });
    });

    it("throws on a generic DB error instead of silently falling back", async () => {
        await expect(getLabourSettingsStrict(failing(Object.assign(new Error("lost connection"), { code: "PROTOCOL_CONNECTION_LOST" })))).rejects.toThrow("lost connection");
    });

    it("an unmigrated column (ER_BAD_FIELD_ERROR) is a definitive quantity / OT-off answer", async () => {
        const err = Object.assign(new Error("Unknown column"), { code: "ER_BAD_FIELD_ERROR", errno: 1054 });
        expect(await getLabourSettingsStrict(failing(err))).toEqual({ labourMode: "QUANTITY", labourOtEnabled: false });
    });
});

describe("getLabourSettings (display-only)", () => {
    it("never throws and falls back to quantity with OT OFF", async () => {
        const spy = vi.spyOn(console, "error").mockImplementation(() => {});
        expect(await getLabourSettings(failing(new Error("boom")))).toEqual({ labourMode: "QUANTITY", labourOtEnabled: false });
        spy.mockRestore();
    });

    it("returns the real values when the DB is healthy", async () => {
        expect(await getLabourSettings(runnerOf([{ labourMode: "PERSON", labourOtEnabled: 1 }]))).toEqual({ labourMode: "PERSON", labourOtEnabled: true });
    });
});
