import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";
import http from "http";

const require = createRequire(import.meta.url);
const { requestJson } = require("../../../RENT_CRON/http-client.js");
const { createJobRunner } = require("../../../RENT_CRON/job-runner.js");

describe("cron requestJson", () => {
    let server;
    const listen = (handler) => new Promise((resolve) => {
        server = http.createServer(handler).listen(0, "127.0.0.1", () => {
            resolve(`http://127.0.0.1:${server.address().port}/x`);
        });
    });
    afterEach(() => { server?.closeAllConnections(); server?.close(); });

    it("returns parsed JSON and rejects on error statuses", async () => {
        const url = await listen((req, res) => {
            res.statusCode = req.method === "GET" ? 200 : 500;
            res.end('{"ok":true}');
        });
        expect(await requestJson({ url, method: "GET", timeoutMs: 2000 })).toEqual({ ok: true });
        await expect(requestJson({ url, method: "POST", body: { a: 1 }, timeoutMs: 2000 })).rejects.toThrow("status: 500");
    });

    it("times out when the server never answers", async () => {
        const url = await listen(() => {});
        await expect(requestJson({ url, method: "GET", timeoutMs: 50 })).rejects.toThrow("timed out");
    });

    it("times out even when the response keeps trickling", async () => {
        const url = await listen((req, res) => {
            const t = setInterval(() => res.write("x"), 10);
            res.on("close", () => clearInterval(t));
        });
        await expect(requestJson({ url, method: "GET", timeoutMs: 80 })).rejects.toThrow("timed out");
    });

    it("rejects when the connection drops mid-response", async () => {
        const url = await listen((req, res) => {
            res.write("partial");
            setTimeout(() => res.destroy(), 20);
        });
        await expect(requestJson({ url, method: "GET", timeoutMs: 5000 })).rejects.not.toThrow("timed out");
    });
});

describe("cron job runner", () => {
    it("does not retry a timed-out job while it is still running", async () => {
        let fail;
        const exec = vi.fn(() => new Promise((_, reject) => { fail = reject; }));
        const runner = createJobRunner({ j: exec });
        const job = { jobKey: "j", maxRetries: 3, timeoutSeconds: 0.03 };

        await expect(runner.runWithRetry(job, {})).rejects.toThrow("timed out");
        expect(exec).toHaveBeenCalledTimes(1);
        expect(runner.isRunning("j")).toBe(true);
        await expect(runner.runWithRetry(job, {})).rejects.toThrow("still running");
        expect(exec).toHaveBeenCalledTimes(1);

        // A late failure must not surface as an unhandled rejection, and frees the job.
        const settled = runner.whenSettled("j");
        fail(new Error("late"));
        await settled;
        expect(runner.isRunning("j")).toBe(false);
    });

    it("still retries ordinary failures", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const exec = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue("done");
        const runner = createJobRunner({ j: exec });
        expect(await runner.runWithRetry({ jobKey: "j", maxRetries: 1, timeoutSeconds: 5 }, {})).toBe("done");
        expect(exec).toHaveBeenCalledTimes(2);
        expect(runner.isRunning("j")).toBe(false);
        warn.mockRestore();
    });
});
