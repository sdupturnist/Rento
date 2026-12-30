import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";

const h = vi.hoisted(() => ({ root: "", save: null }));
vi.mock("@/app/lib/file-storage", () => ({ getUploadRootDir: () => h.root }));
vi.mock("@/app/lib/storage", () => ({ getStorage: async () => ({ save: (...a) => h.save(...a) }) }));

import { appendLogLine } from "@/app/lib/file-logging";

const INTERVAL = 5 * 60 * 1000;
const linesOf = (call) => call[0].buffer.toString("utf8").trim().split("\n").length;

describe("S3 log mirror throttling", () => {
    let file;
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        vi.stubEnv("STORAGE_DRIVER", "s3");
        h.root = await fs.mkdtemp(path.join(os.tmpdir(), "file-logging-"));
        h.save = vi.fn(async () => {});
        file = path.join(h.root, "audit_logs", "2026-12-30.jsonl");
        globalThis.__rentoLogMirrorEntries.clear();
    });
    afterEach(async () => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
        await fs.rm(h.root, { recursive: true, force: true });
    });

    // Wait for the pending interval timer, i.e. the current upload has finished.
    const uploadDone = () => vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));

    it("collapses many lines into one immediate and one trailing full upload", async () => {
        await appendLogLine(file, { action: "A" });
        await uploadDone();
        for (let i = 0; i < 50; i++) await appendLogLine(file, { action: "B" });
        expect(h.save).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(INTERVAL);
        await uploadDone();
        expect(h.save).toHaveBeenCalledTimes(2);
        expect(linesOf(h.save.mock.calls[1])).toBe(51);
        expect(h.save.mock.calls[1][0].key).toBe("audit_logs/2026-12-30.jsonl");
    });

    it("forgets an idle file and uploads immediately on its next line", async () => {
        await appendLogLine(file, { action: "A" });
        await uploadDone();
        vi.advanceTimersByTime(INTERVAL);
        expect(globalThis.__rentoLogMirrorEntries.size).toBe(0);
        expect(h.save).toHaveBeenCalledTimes(1);
        await appendLogLine(file, { action: "B" });
        await uploadDone();
        expect(h.save).toHaveBeenCalledTimes(2);
    });

    it("never has two uploads of one file in flight", async () => {
        let finish;
        h.save = vi.fn(() => new Promise((r) => { finish = r; }));
        await appendLogLine(file, { action: "A" });
        await vi.waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
        await appendLogLine(file, { action: "B" });
        vi.advanceTimersByTime(INTERVAL * 3);
        expect(h.save).toHaveBeenCalledTimes(1);
        finish();
        await uploadDone();
        vi.advanceTimersByTime(INTERVAL);
        await vi.waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
        finish();
    });

    it("keeps mirroring after a failed upload, and does nothing for local storage", async () => {
        const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        h.save = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue();
        await appendLogLine(file, { action: "A" });
        await uploadDone();
        await appendLogLine(file, { action: "B" });
        vi.advanceTimersByTime(INTERVAL);
        await uploadDone();
        expect(linesOf(h.save.mock.calls[1])).toBe(2);
        errSpy.mockRestore();

        vi.stubEnv("STORAGE_DRIVER", "local");
        await appendLogLine(path.join(h.root, "other.jsonl"), { action: "C" });
        expect(globalThis.__rentoLogMirrorEntries.size).toBe(1);
    });
});
