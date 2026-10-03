import { describe, it, expect, vi } from "vitest";
import { createRequire } from "module";
import { isRetrySafeSql } from "./db-retry";

describe("isRetrySafeSql", () => {
    it("allows read-only statements", () => {
        for (const sql of ["SELECT 1", "  select * from vehicles", "(SELECT 1) UNION (SELECT 2)", "SHOW TABLES", "DESCRIBE vehicles", "EXPLAIN SELECT 1"]) {
            expect(isRetrySafeSql(sql), sql).toBe(true);
        }
    });
    it("never allows writes to be replayed", () => {
        for (const sql of [
            "INSERT INTO invoices (a) VALUES (?)", "UPDATE vehicles SET status = ?", "DELETE FROM x WHERE id = ?",
            "REPLACE INTO x VALUES (1)", "  insert into x values (1)", "CALL do_things()", "SET @a = 1",
            "SELECT id FROM t WHERE id = ? FOR UPDATE", "SELECT * FROM t LOCK IN SHARE MODE", "SELECT 1 INTO OUTFILE '/tmp/x'",
        ]) {
            expect(isRetrySafeSql(sql), sql).toBe(false);
        }
    });
    it("rejects non-strings", () => {
        expect(isRetrySafeSql(undefined)).toBe(false);
        expect(isRetrySafeSql(null)).toBe(false);
    });
});

// RENT_CRON/db.js carries its own copy of the rule and the MySQL named-lock helper.
describe("RENT_CRON/db.js", () => {
    const requireCjs = createRequire(import.meta.url);
    const cron = requireCjs("../../../RENT_CRON/db.js");

    it("has the same retry rule as the app copy", () => {
        for (const sql of ["SELECT 1", "INSERT INTO t VALUES (1)", "UPDATE t SET a=1", "SELECT a FROM t FOR UPDATE", "(select 1)", "SHOW TABLES"]) {
            expect(cron.isRetrySafeSql(sql), sql).toBe(isRetrySafeSql(sql));
        }
    });

    it("acquireNamedLock returns a releasable handle, or null when another process holds the lock", async () => {
        // The exact mysql2 instance RENT_CRON/db.js resolves (its own node_modules), patched in place.
        const mysql = createRequire(requireCjs.resolve("../../../RENT_CRON/db.js"))("mysql2/promise");
        const original = mysql.createPool;
        const calls = [];
        let lockFree = true;
        const connection = {
            query: vi.fn(async (sql, params) => {
                calls.push([sql, params]);
                if (/GET_LOCK/.test(sql)) return [[{ got: lockFree ? 1 : 0 }]];
                return [[{}]];
            }),
            release: vi.fn(),
        };
        mysql.createPool = () => ({ on() {}, getConnection: async () => connection });
        try {
            const first = await cron.acquireNamedLock("rento:cron:daily_time_logs");
            expect(first).not.toBeNull();
            expect(calls[0]).toEqual(["SELECT GET_LOCK(?, 0) AS got", ["rento:cron:daily_time_logs"]]);
            expect(connection.release).not.toHaveBeenCalled(); // held while the job runs
            await first.release();
            expect(calls.at(-1)[0]).toMatch(/RELEASE_LOCK/);
            expect(connection.release).toHaveBeenCalledTimes(1);

            lockFree = false;
            connection.release.mockClear();
            const second = await cron.acquireNamedLock("rento:cron:daily_time_logs");
            expect(second).toBeNull();
            expect(connection.release).toHaveBeenCalledTimes(1); // connection returned to the pool
        } finally {
            mysql.createPool = original;
        }
    });
});
