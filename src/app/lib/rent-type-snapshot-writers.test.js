import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "fs";
import path from "path";

const insertCalls = [];
const mockVehicle = { regNo: "V-1", baseRentAmount: 800, baseRentType: "DAILY" };

vi.mock("@/app/lib/daily-time-log-columns", () => ({ ensureDailyTimeLogColumns: vi.fn() }));
vi.mock("@/app/lib/labour-mode", () => ({ getLabourSettingsStrict: vi.fn(async () => ({ labourOtEnabled: true })) }));
vi.mock("@/app/lib/availability", () => ({ checkTimeLogShiftConflict: vi.fn(async () => ({ conflict: false })) }));
vi.mock("@/app/lib/db", () => {
    const tx = {
        execute: vi.fn(async (sql, params) => {
            if (/INSERT INTO `daily_time_logs`/.test(sql)) { insertCalls.push({ sql, params }); return [{ insertId: 1 }]; }
            if (/FROM `projects`/.test(sql)) return [[]];
            if (/FROM `assignment_blocks` b/.test(sql)) {
                return [[{ id: 7, blockType: "VEHICLE", vehicleId: 1, withOperator: 0, startDate: "2026-06-08", endDate: "2026-06-30",
                           enableAutoTimeLogs: 1, includeWeekendsForAutoLogs: 1, plannedOvertimeHours: 0, isTimedShift: 0, isBillable: 1, status: "ACTIVE" }]];
            }
            if (/FROM `daily_time_logs` WHERE assignmentBlockId/.test(sql)) return [[]];
            if (/FROM `vehicles`/.test(sql)) return [[mockVehicle]];
            return [[]];
        }),
    };
    return {
        dbTenant: vi.fn(async (sql) => {
            if (/company_settings/.test(sql)) return [[{ fullDayHours: 8, overtimeStartsAfter: 8, weekendDays: [] }]];
            if (/assignment_settings/.test(sql)) return [[{}]];
            if (/FROM `assignments` a/.test(sql)) return [[{ id: 1, customerId: 1, projectId: null, isInternal: 0 }]];
            return [[]];
        }),
        withTenantTransaction: vi.fn(async (cb) => cb(tx)),
    };
});

import { generateDailyTimeLogs } from "@/app/services/timeLogGenerator";

const ROOT = path.resolve(__dirname, "../../..");

/** Split on top-level commas (ignores commas inside (), [], and quotes). */
function splitTop(str) {
    const out = []; let depth = 0, cur = "", q = null;
    for (const ch of str) {
        if (q) { cur += ch; if (ch === q) q = null; continue; }
        if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
        if ("([{".includes(ch)) depth++;
        if (")]}".includes(ch)) depth--;
        if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
}
const stripComments = (s) => s.replace(/\/\/.*$/gm, "");

/** Parse every `INSERT INTO daily_time_logs (cols) VALUES (vals) , [params]` in a source file. */
function parseInserts(file) {
    const src = fs.readFileSync(path.join(ROOT, file), "utf8");
    const results = [];
    const re = /INSERT INTO \\`daily_time_logs\\` \(([\s\S]*?)\)\s*VALUES \(([\s\S]*?)\)\s*(?:`|\n\s*`)\s*,\s*\[([\s\S]*?)\n\s*\]\s*\)/g;
    let m;
    while ((m = re.exec(src))) {
        const cols = splitTop(stripComments(m[1]));
        const vals = splitTop(m[2]);
        const params = splitTop(stripComments(m[3]));
        results.push({ hasCol: cols.includes("rentTypeSnapshot"), cols: cols.length, vals: vals.length, qs: vals.filter(v => v === "?").length, params: params.length, paramText: m[3] });
    }
    return results;
}

describe("auto generator (src/app/services/timeLogGenerator.js) sets the snapshot", () => {
    beforeEach(() => { insertCalls.length = 0; });

    const colMap = ({ sql, params }) => {
        const cols = splitTop(sql.match(/\(([\s\S]*?)\)\s*VALUES/)[1]).map(c => c.replace(/[`\s]/g, ""));
        const vals = splitTop(sql.match(/VALUES \(([\s\S]*?)\)\s*$/)[1]);
        expect(cols.length).toBe(vals.length);
        expect(vals.filter(v => v === "?").length).toBe(params.length);
        let pi = 0; const byCol = {};
        cols.forEach((c, i) => { byCol[c] = vals[i] === "?" ? params[pi++] : vals[i]; });
        return byCol;
    };

    it("VEHICLE log gets rateSnapshot AND rentTypeSnapshot from the vehicle row; counts line up", async () => {
        await generateDailyTimeLogs(new Date(2026, 5, 10));
        expect(insertCalls).toHaveLength(1);
        const byCol = colMap(insertCalls[0]);
        expect(byCol.rateSnapshot).toBe(800);
        expect(byCol.rentTypeSnapshot).toBe("DAILY");
    });

    it("no rate -> no unit", async () => {
        mockVehicle.baseRentAmount = null;
        try {
            await generateDailyTimeLogs(new Date(2026, 5, 10));
            const byCol = colMap(insertCalls[0]);
            expect(byCol.rateSnapshot).toBeNull();
            expect(byCol.rentTypeSnapshot).toBeNull();
        } finally { mockVehicle.baseRentAmount = 800; }
    });
});

describe("every writer of daily_time_logs.rateSnapshot also writes rentTypeSnapshot", () => {
    const files = [
        "src/app/services/timeLogGenerator.js",
        "src/app/api/time-logs/route.js", // manual create
        "src/app/api/admin/generate-missing-logs/route.js",
    ];
    // gitignored sibling daemon; present on disk in the dev checkout
    if (fs.existsSync(path.join(ROOT, "RENT_CRON/jobs/timeLogGenerator.js"))) files.push("RENT_CRON/jobs/timeLogGenerator.js");

    for (const f of files) {
        it(`${f}: VEHICLE insert carries the unit with consistent column/value/param counts`, () => {
            const withUnit = parseInserts(f).filter(r => r.hasCol);
            expect(withUnit.length).toBeGreaterThan(0);
            for (const r of withUnit) {
                expect(r.vals).toBe(r.cols);
                expect(r.qs).toBe(r.params);
                expect(r.paramText).toContain("rentTypeSnapshot");
            }
        });
        it(`${f}: reads vehicles.baseRentType wherever it snapshots baseRentAmount`, () => {
            const s = fs.readFileSync(path.join(ROOT, f), "utf8");
            expect(s).toMatch(/baseRentAmount, baseRentType FROM/);
            expect(s).toMatch(/rentTypeSnapshot = rateSnapshot != null/);
        });
    }

    it("the lazy ensure helpers (app + RENT_CRON) self-heal the column", () => {
        for (const f of ["src/app/lib/daily-time-log-columns.js", "src/app/lib/timesheet-line-columns.js", "RENT_CRON/columns.js"]) {
            const p = path.join(ROOT, f);
            if (!fs.existsSync(p)) continue;
            expect(fs.readFileSync(p, "utf8")).toContain("ADD COLUMN `rentTypeSnapshot`");
        }
    });

    it("replace-vehicle reprices moved logs with the NEW vehicle's unit", () => {
        const s = fs.readFileSync(path.join(ROOT, "src/app/api/assignments/[id]/blocks/[blockId]/replace-vehicle/route.js"), "utf8");
        expect(s).toContain("rateSnapshot = ?, rentTypeSnapshot = ?");
        expect(s).toContain("await ensureDailyTimeLogColumns()");
    });
});
