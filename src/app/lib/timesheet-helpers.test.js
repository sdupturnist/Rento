import { describe, it, expect } from "vitest";
import { aggregateLogsIntoLines, timesheetCoversAssignmentSql } from "./timesheet-helpers";

describe("timesheet helpers - aggregateLogsIntoLines", () => {
    const defaultSettings = {
        fullDayHours: 8,
        overtimeStartsAfter: 10,
        overtimeMultiplier: 1.5,
        holidayMultiplier: 2.0
    };

    it("should calculate vehicle daily billing: 3 hours bills exactly 1 day, operator bills actual 3 hours", () => {
        const logs = [
            {
                blockType: "VEHICLE",
                date: "2026-06-08",
                vehicleId: 1,
                operatorId: 101,
                workedHours: 3,
                isHoliday: false,
                isWeekend: false,
                baseRentAmount: 800, // base rent for daily billing
                baseRentType: "DAILY",
                defaultRentCycle: "DAILY",
                block_billingCycle: "DAILY",
                hourlyRate: 50,
                operator_name: "John Doe",
                vehicle_regNo: "V-1234"
            }
        ];

        const results = aggregateLogsIntoLines(logs, defaultSettings);

        // Should return 2 entries: 1 for vehicle (V-2026-06-08-1-0) and 1 for operator (O-2026-06-08-101)
        expect(results).toHaveLength(2);

        const vehicle = results.find(r => r.blockType === "VEHICLE");
        const operator = results.find(r => r.blockType === "OPERATOR");

        // Vehicle cost: workedHours (3) <= fullDayHours (8), so bills flat daily rent of 800
        expect(vehicle.calculatedAmount).toBe(800);
        // Real worked hours stay 3 (untouched); billedHours surfaces the full-day floor (8)
        // that's implicit in the flat 800 cost above.
        expect(vehicle.regularHours).toBe(3);
        expect(vehicle.billedHours).toBe(8);

        // Operator: bills 3 regular hours at operator rate (50) = 150. No overtime.
        expect(operator.regularHours).toBe(3);
        expect(operator.overtimeHours).toBe(0);
        expect(operator.calculatedAmount).toBe(150);
    });

    it("should calculate vehicle daily billing: 11 hours bills 1 day + 3 extra hours, operator bills 10 regular + 1 overtime", () => {
        const logs = [
            {
                blockType: "VEHICLE",
                date: "2026-06-08",
                vehicleId: 1,
                operatorId: 101,
                workedHours: 11,
                isHoliday: false,
                isWeekend: false,
                baseRentAmount: 800,
                baseRentType: "DAILY",
                defaultRentCycle: "DAILY",
                block_billingCycle: "DAILY",
                hourlyRate: 50,
                operator_name: "John Doe",
                vehicle_regNo: "V-1234"
            }
        ];

        const results = aggregateLogsIntoLines(logs, defaultSettings);

        expect(results).toHaveLength(2);

        const vehicle = results.find(r => r.blockType === "VEHICLE");
        const operator = results.find(r => r.blockType === "OPERATOR");

        // Vehicle cost: 11 hours (1 day + 3 extra hours). Hourly rate = 800 / 8 = 100.
        // Cost = 800 + (11 - 8) * 100 = 800 + 300 = 1100.
        expect(vehicle.calculatedAmount).toBe(1100);
        // Already over the full-day floor — billedHours equals the real worked hours (11),
        // same number, nothing to surface as "different".
        expect(vehicle.billedHours).toBe(11);

        // Operator: overtime starts after 10 hours.
        // 10 regular hours + 1 overtime hour.
        // Cost = 10 * 50 + 1 * 50 * 1.5 = 500 + 75 = 575.
        expect(operator.regularHours).toBe(10);
        expect(operator.overtimeHours).toBe(1);
        expect(operator.calculatedAmount).toBe(575);
    });

    it("should calculate vehicle hourly billing: 12 hours bills flat hourly rate for vehicle, operator bills 10 regular + 2 overtime", () => {
        const logs = [
            {
                blockType: "VEHICLE",
                date: "2026-06-08",
                vehicleId: 1,
                operatorId: 101,
                workedHours: 12,
                isHoliday: false,
                isWeekend: false,
                baseRentAmount: 100, // hourly rate
                baseRentType: "HOURLY",
                defaultRentCycle: "HOURLY",
                block_billingCycle: "HOURLY",
                hourlyRate: 50,
                operator_name: "John Doe",
                vehicle_regNo: "V-1234"
            }
        ];

        const results = aggregateLogsIntoLines(logs, defaultSettings);

        expect(results).toHaveLength(2);

        const vehicle = results.find(r => r.blockType === "VEHICLE");
        const operator = results.find(r => r.blockType === "OPERATOR");

        // Vehicle hourly cost = 12 * 100 = 1200
        expect(vehicle.calculatedAmount).toBe(1200);
        // Hourly billing never floors to a full day — billedHours always equals actual.
        expect(vehicle.billedHours).toBe(12);

        // Operator: 10 regular + 2 overtime.
        // Cost = 10 * 50 + 2 * 50 * 1.5 = 500 + 150 = 650.
        expect(operator.regularHours).toBe(10);
        expect(operator.overtimeHours).toBe(2);
        expect(operator.calculatedAmount).toBe(650);
    });

    it("should use the assignment's billingCycle when the block leaves it unset, in preference to the vehicle's own defaultRentCycle", () => {
        const logs = [
            {
                blockType: "VEHICLE",
                date: "2026-06-08",
                vehicleId: 1,
                operatorId: 101,
                workedHours: 3,
                isHoliday: false,
                isWeekend: false,
                baseRentAmount: 800,
                baseRentType: "DAILY",
                defaultRentCycle: "HOURLY", // vehicle's own master-record default — should be overridden
                block_billingCycle: null, // block left blank — falls through
                assignment_billingCycle: "DAILY", // assignment's setting should win over the vehicle default
                hourlyRate: 50,
                operator_name: "John Doe",
                vehicle_regNo: "V-1234"
            }
        ];

        const results = aggregateLogsIntoLines(logs, defaultSettings);
        const vehicle = results.find(r => r.blockType === "VEHICLE");

        // Daily billing: 3 worked hours <= 8 fullDayHours, so bills the flat daily rent (800),
        // not 3 * hourly-equivalent — proves assignment_billingCycle="DAILY" won, not the
        // vehicle's own defaultRentCycle="HOURLY".
        expect(vehicle.calculatedAmount).toBe(800);
    });

    it("should still fall back to the vehicle's defaultRentCycle when neither the block nor the assignment set one", () => {
        const logs = [
            {
                blockType: "VEHICLE",
                date: "2026-06-08",
                vehicleId: 1,
                operatorId: 101,
                workedHours: 12,
                isHoliday: false,
                isWeekend: false,
                baseRentAmount: 100,
                baseRentType: "HOURLY",
                defaultRentCycle: "HOURLY",
                block_billingCycle: null,
                assignment_billingCycle: null,
                hourlyRate: 50,
                operator_name: "John Doe",
                vehicle_regNo: "V-1234"
            }
        ];

        const results = aggregateLogsIntoLines(logs, defaultSettings);
        const vehicle = results.find(r => r.blockType === "VEHICLE");

        // Hourly billing: 12 * 100 = 1200, proving the vehicle default is still reachable when
        // both higher-priority sources are unset.
        expect(vehicle.calculatedAmount).toBe(1200);
    });

    it("should not floor billedHours to a full day when zero hours were actually worked", () => {
        const logs = [
            {
                blockType: "VEHICLE",
                date: "2026-06-08",
                vehicleId: 1,
                operatorId: 101,
                workedHours: 0,
                isHoliday: false,
                isWeekend: false,
                baseRentAmount: 800,
                baseRentType: "DAILY",
                defaultRentCycle: "DAILY",
                block_billingCycle: "DAILY",
                hourlyRate: 50,
                operator_name: "John Doe",
                vehicle_regNo: "V-1234"
            }
        ];

        const results = aggregateLogsIntoLines(logs, defaultSettings);
        const vehicle = results.find(r => r.blockType === "VEHICLE");

        // Zero worked hours bills zero — must not be floored to fullDayHours (8).
        expect(vehicle.calculatedAmount).toBe(0);
        expect(vehicle.billedHours).toBe(0);
    });

    it("should compute billedHours for a standalone VEHICLE block (no operator) the same way as the combo branch", () => {
        const logs = [
            {
                blockType: "VEHICLE",
                date: "2026-06-08",
                vehicleId: 1,
                operatorId: null,
                workedHours: 4,
                isHoliday: false,
                isWeekend: false,
                baseRentAmount: 800,
                baseRentType: "DAILY",
                defaultRentCycle: "DAILY",
                block_billingCycle: "DAILY",
                vehicle_regNo: "V-1234"
            }
        ];

        const results = aggregateLogsIntoLines(logs, defaultSettings);

        expect(results).toHaveLength(1);
        const vehicle = results[0];
        expect(vehicle.blockType).toBe("VEHICLE");
        expect(vehicle.regularHours).toBe(4);
        expect(vehicle.calculatedAmount).toBe(800);
        // Same full-day floor as the combo branch: 4 actual, 8 billed.
        expect(vehicle.billedHours).toBe(8);
    });

    it("should split a THIRD_PARTY vehicle without operator into normal + OT, amount unchanged", () => {
        const base = {
            blockType: "VEHICLE", date: "2026-12-11", vehicleId: 9, operatorId: null,
            workedHours: 15, isHoliday: false, isWeekend: false,
            baseRentAmount: 800, baseRentType: "DAILY", block_billingCycle: "DAILY", vehicle_regNo: "TP-1",
        };
        const [tp] = aggregateLogsIntoLines([{ ...base, vehicle_ownership: "THIRD_PARTY" }], defaultSettings);
        const [own] = aggregateLogsIntoLines([{ ...base, vehicle_ownership: "OWN" }], defaultSettings);

        expect(tp.regularHours).toBe(10);
        expect(tp.overtimeHours).toBe(5);
        expect(tp.holidayHours).toBe(0);
        expect(own.regularHours).toBe(15);
        expect(own.overtimeHours).toBe(0);
        // Billing is unchanged by the split.
        expect(tp.calculatedAmount).toBe(own.calculatedAmount);
        expect(tp.billedHours).toBe(own.billedHours);
    });

    it("should leave billedHours null for OPERATOR/MATERIAL/LABOUR lines, which never diverge from actual", () => {
        const logs = [
            { blockType: "OPERATOR", date: "2026-06-08", operatorId: 101, workedHours: 6, hourlyRate: 50, operator_name: "John Doe" },
            { blockType: "MATERIAL", date: "2026-06-08", materialId: 5, quantity: 2, material_costPerDay: 100, material_name: "Sand" },
            { blockType: "LABOUR", date: "2026-06-08", labourTypeId: 7, quantity: 3, labour_costPerDay: 40, labour_type_name: "Mason" },
        ];

        const results = aggregateLogsIntoLines(logs, defaultSettings);

        expect(results).toHaveLength(3);
        results.forEach(r => expect(r.billedHours).toBeNull());
    });

    it("should calculate based on project overrides: 12 hours bills 9 hours regular and 3 hours extra for vehicle, operator bills 11 regular + 1 overtime", () => {
        const projectSettings = {
            fullDayHours: 9,
            overtimeStartsAfter: 11,
            overtimeMultiplier: 1.5,
            holidayMultiplier: 2.0
        };

        const logs = [
            {
                blockType: "VEHICLE",
                date: "2026-06-08",
                vehicleId: 1,
                operatorId: 101,
                workedHours: 12,
                isHoliday: false,
                isWeekend: false,
                baseRentAmount: 900,
                baseRentType: "DAILY",
                defaultRentCycle: "DAILY",
                block_billingCycle: "DAILY",
                hourlyRate: 50,
                operator_name: "John Doe",
                vehicle_regNo: "V-1234"
            }
        ];

        const results = aggregateLogsIntoLines(logs, projectSettings);

        expect(results).toHaveLength(2);

        const vehicle = results.find(r => r.blockType === "VEHICLE");
        const operator = results.find(r => r.blockType === "OPERATOR");

        // Vehicle cost: 12 hours (1 day of 9 hours + 3 extra hours). Hourly rate = 900 / 9 = 100.
        // Cost = 900 + (12 - 9) * 100 = 900 + 300 = 1200.
        expect(vehicle.calculatedAmount).toBe(1200);

        // Operator: overtime starts after 11 hours.
        // 11 regular hours + 1 overtime hour.
        // Cost = 11 * 50 + 1 * 50 * 1.5 = 550 + 75 = 625.
        expect(operator.regularHours).toBe(11);
        expect(operator.overtimeHours).toBe(1);
        expect(operator.calculatedAmount).toBe(625);
    });

    describe("weekend treatment: vehicle+operator block and detour vehicle+operator child block", () => {
        // fullDayHours=10, overtimeStartsAfter=10, overtimeMultiplier=1.5, holidayMultiplier=2.0
        // Vehicle: HOURLY rate 100/hr. Operator: 50/hr. Worked 12 hrs on a weekend day (2 hrs over threshold).
        const weekendSettings = {
            fullDayHours: 10,
            overtimeStartsAfter: 10,
            overtimeMultiplier: 1.5,
            holidayMultiplier: 2.0,
        };

        const makeLog = (weekendTreatedAsMarker, detourBlockId = null) => ({
            blockType: "VEHICLE",
            date: "2026-07-04", // a Saturday
            vehicleId: 1,
            operatorId: 101,
            workedHours: 12,
            isHoliday: false,
            isWeekend: true,
            baseRentAmount: 100,
            baseRentType: "HOURLY",
            defaultRentCycle: "HOURLY",
            block_billingCycle: "HOURLY",
            hourlyRate: 50,
            operator_name: "John Doe",
            vehicle_regNo: "V-1234",
            detourBlockId,
        });

        it.each([
            ["standalone VEHICLE+operator block", null],
            ["detour child VEHICLE+operator block", 55],
        ])("%s — NORMAL: vehicle unaffected (1200), operator uses standard OT split (10 reg + 2 OT@1.5x = 650)", (_label, detourBlockId) => {
            const logs = [makeLog("NORMAL", detourBlockId)];
            const results = aggregateLogsIntoLines(logs, { ...weekendSettings, weekendTreatedAs: "NORMAL" });

            const vehicle = results.find(r => r.blockType === "VEHICLE");
            const operator = results.find(r => r.blockType === "OPERATOR");

            // Vehicle: weekday and weekend behave identically — all worked hours are regular, no overtime bucket.
            expect(vehicle.regularHours).toBe(12);
            expect(vehicle.overtimeHours).toBe(0);
            expect(vehicle.calculatedAmount).toBe(1200); // 12 * 100
            expect(vehicle.detourBlockId).toBe(detourBlockId);

            // Operator: NORMAL falls through to the standard threshold split (same as a weekday) —
            // hours above overtimeStartsAfter still get the overtime multiplier, they aren't paid flat.
            expect(operator.regularHours).toBe(10);
            expect(operator.overtimeHours).toBe(2);
            expect(operator.calculatedAmount).toBe(650); // 10*50 + 2*50*1.5
            expect(operator.detourBlockId).toBe(detourBlockId);
        });

        it.each([
            ["standalone VEHICLE+operator block", null],
            ["detour child VEHICLE+operator block", 55],
        ])("%s — OVERTIME: vehicle unaffected (1200), operator's full worked hours billed at OT multiplier (900)", (_label, detourBlockId) => {
            const logs = [makeLog("OVERTIME", detourBlockId)];
            const results = aggregateLogsIntoLines(logs, { ...weekendSettings, weekendTreatedAs: "OVERTIME" });

            const vehicle = results.find(r => r.blockType === "VEHICLE");
            const operator = results.find(r => r.blockType === "OPERATOR");

            expect(vehicle.regularHours).toBe(12);
            expect(vehicle.overtimeHours).toBe(0);
            expect(vehicle.calculatedAmount).toBe(1200); // 12 * 100, same as NORMAL/HOLIDAY

            // Operator: all 12 worked hours (not just the 2 above threshold) go to the overtime bucket.
            expect(operator.regularHours).toBe(0);
            expect(operator.overtimeHours).toBe(12);
            expect(operator.calculatedAmount).toBe(900); // 12*50*1.5
        });

        it.each([
            ["standalone VEHICLE+operator block", null],
            ["detour child VEHICLE+operator block", 55],
        ])("%s — HOLIDAY: vehicle unaffected (1200), operator's full worked hours billed at holiday multiplier (1200)", (_label, detourBlockId) => {
            const logs = [makeLog("HOLIDAY", detourBlockId)];
            const results = aggregateLogsIntoLines(logs, { ...weekendSettings, weekendTreatedAs: "HOLIDAY" });

            const vehicle = results.find(r => r.blockType === "VEHICLE");
            const operator = results.find(r => r.blockType === "OPERATOR");

            expect(vehicle.regularHours).toBe(12);
            expect(vehicle.overtimeHours).toBe(0);
            expect(vehicle.calculatedAmount).toBe(1200); // 12 * 100, same as NORMAL/OVERTIME

            expect(operator.regularHours).toBe(0);
            expect(operator.overtimeHours).toBe(0);
            expect(operator.holidayHours).toBe(12);
            expect(operator.calculatedAmount).toBe(1200); // 12*50*2.0
        });

        it("weekday: vehicle also never gets an overtime bucket, even beyond fullDayHours", () => {
            const log = { ...makeLog("NORMAL"), date: "2026-07-06", isWeekend: false }; // a Monday
            const results = aggregateLogsIntoLines([log], { ...weekendSettings, weekendTreatedAs: "OVERTIME" });

            const vehicle = results.find(r => r.blockType === "VEHICLE");
            expect(vehicle.regularHours).toBe(12);
            expect(vehicle.overtimeHours).toBe(0);
            expect(vehicle.calculatedAmount).toBe(1200); // 12 * 100
        });
    });

    describe("shift-aware grouping (isTimedShift)", () => {
        const shiftSettings = { fullDayHours: 8, overtimeStartsAfter: 8, overtimeMultiplier: 1.5, holidayMultiplier: 2.0 };

        it("two independent same-day OPERATOR shifts on different blocks produce two separate lines, each with independent OT", () => {
            const logs = [
                {
                    blockType: "OPERATOR", date: "2026-07-18", operatorId: 5, assignmentBlockId: 101,
                    workedHours: 6, isHoliday: false, isWeekend: false, hourlyRate: 50, operator_name: "Ali",
                    isTimedShift: true, shiftStartAt: new Date(2026, 6, 18, 6, 0, 0),
                },
                {
                    blockType: "OPERATOR", date: "2026-07-18", operatorId: 5, assignmentBlockId: 102,
                    workedHours: 6, isHoliday: false, isWeekend: false, hourlyRate: 50, operator_name: "Ali",
                    isTimedShift: true, shiftStartAt: new Date(2026, 6, 18, 18, 0, 0),
                },
            ];
            const results = aggregateLogsIntoLines(logs, shiftSettings);

            expect(results).toHaveLength(2);
            // Each shift's 6h sits entirely under the 8h threshold on its own — all regular, no OT.
            for (const line of results) {
                expect(line.regularHours).toBe(6);
                expect(line.overtimeHours).toBe(0);
                expect(line.calculatedAmount).toBe(300); // 6*50
            }
            // Had these merged (legacy same-resource/day behavior), the combined 12h against an
            // 8h threshold would give 8 regular + 4 OT — proving independence, not just a count check.
            const totalRegular = results.reduce((s, l) => s + l.regularHours, 0);
            const totalOvertime = results.reduce((s, l) => s + l.overtimeHours, 0);
            expect(totalRegular).toBe(12);
            expect(totalOvertime).toBe(0);
        });

        it("resourceNameSnapshot includes the shift time label, including overnight (+1) notation", () => {
            const logs = [{
                blockType: "OPERATOR", date: "2026-07-18", operatorId: 5, assignmentBlockId: 101,
                workedHours: 8, isHoliday: false, isWeekend: false, hourlyRate: 50, operator_name: "Ali",
                isTimedShift: true, shiftStartAt: new Date(2026, 6, 18, 22, 0, 0),
            }];
            const results = aggregateLogsIntoLines(logs, shiftSettings);
            expect(results[0].resourceNameSnapshot).toBe("Ali [10:00 PM–06:00 AM (+1)]");
        });

        it("a VEHICLE+operator timed shift pair splits into a distinctly-keyed vehicle line and operator line", () => {
            const logs = [
                {
                    blockType: "VEHICLE", date: "2026-07-18", vehicleId: 1, operatorId: 5, assignmentBlockId: 101,
                    workedHours: 6, isHoliday: false, isWeekend: false,
                    baseRentAmount: 100, baseRentType: "HOURLY", defaultRentCycle: "HOURLY", block_billingCycle: "HOURLY",
                    hourlyRate: 50, operator_name: "Ali", vehicle_regNo: "V-1", isTimedShift: true,
                    shiftStartAt: new Date(2026, 6, 18, 6, 0, 0),
                },
                {
                    blockType: "VEHICLE", date: "2026-07-18", vehicleId: 1, operatorId: 5, assignmentBlockId: 102,
                    workedHours: 6, isHoliday: false, isWeekend: false,
                    baseRentAmount: 100, baseRentType: "HOURLY", defaultRentCycle: "HOURLY", block_billingCycle: "HOURLY",
                    hourlyRate: 50, operator_name: "Ali", vehicle_regNo: "V-1", isTimedShift: true,
                    shiftStartAt: new Date(2026, 6, 18, 18, 0, 0),
                },
            ];
            const results = aggregateLogsIntoLines(logs, shiftSettings);
            // 2 vehicle lines + 2 operator lines = 4, not 2 (which is what legacy same-vehicle/day merging would give)
            expect(results).toHaveLength(4);
            expect(results.filter(r => r.blockType === "VEHICLE")).toHaveLength(2);
            expect(results.filter(r => r.blockType === "OPERATOR")).toHaveLength(2);
        });

        it("legacy (non-timed) same-resource/day rows still merge into one line regardless of assignmentBlockId, unaffected by shift support", () => {
            const logs = [
                { blockType: "OPERATOR", date: "2026-07-18", operatorId: 5, assignmentBlockId: 101, workedHours: 4, isHoliday: false, isWeekend: false, hourlyRate: 50, operator_name: "Ali" },
                { blockType: "OPERATOR", date: "2026-07-18", operatorId: 5, assignmentBlockId: 202, workedHours: 4, isHoliday: false, isWeekend: false, hourlyRate: 50, operator_name: "Ali" },
            ];
            const results = aggregateLogsIntoLines(logs, shiftSettings);
            expect(results).toHaveLength(1);
            expect(results[0].regularHours).toBe(8);
            expect(results[0].resourceNameSnapshot).toBe("Ali");
        });
    });

    describe("person-mode labour", () => {
        const mk = (over = {}) => ({
            blockType: "LABOUR", labourMode: "PERSON", date: "2026-06-08",
            labourTypeId: 7, quantity: 1, workedHours: 11, isHoliday: false, isWeekend: false,
            rateSnapshot: 10, labour_type_name: "Ali Khan", ...over,
        });

        it("bills hours like an operator with OT (otStarts 10: 10 reg + 1 OT)", () => {
            const [line] = aggregateLogsIntoLines([mk()], defaultSettings);
            expect(line.labourMode).toBe("PERSON");
            expect(line.quantity).toBe(1);
            expect(line.regularHours).toBe(10);
            expect(line.overtimeHours).toBe(1);
            expect(line.calculatedAmount).toBeCloseTo(10 * 10 + 1 * 10 * 1.5);
        });

        it("folds OT into regular when labourOtEnabled is false", () => {
            const [line] = aggregateLogsIntoLines([mk()], { ...defaultSettings, labourOtEnabled: false });
            expect(line.regularHours).toBe(11);
            expect(line.overtimeHours).toBe(0);
            expect(line.calculatedAmount).toBeCloseTo(110);
        });

        it("keeps the holiday premium when OT is off", () => {
            const [line] = aggregateLogsIntoLines([mk({ isHoliday: true, workedHours: 8 })], { ...defaultSettings, labourOtEnabled: false });
            expect(line.holidayHours).toBe(8);
            expect(line.calculatedAmount).toBeCloseTo(8 * 10 * 2);
        });

        it("leaves quantity-mode labour untouched (qty x rate, no hours)", () => {
            const [line] = aggregateLogsIntoLines([
                { blockType: "LABOUR", labourMode: "QUANTITY", date: "2026-06-08", labourTypeId: 3, quantity: 5, workedHours: 0, rateSnapshot: 100 },
            ], defaultSettings);
            expect(line.labourMode).toBe("QUANTITY");
            expect(line.quantity).toBe(5);
            expect(line.calculatedAmount).toBe(500);
            expect(line.regularHours).toBe(0);
        });

        it("branches on the log's own snapshot, not a global flag", () => {
            const lines = aggregateLogsIntoLines([
                mk(),
                { blockType: "LABOUR", labourMode: "QUANTITY", date: "2026-06-08", labourTypeId: 3, quantity: 2, rateSnapshot: 50 },
            ], defaultSettings);
            expect(lines).toHaveLength(2);
        });
    });
});

describe("timesheetCoversAssignmentSql", () => {
    it("covers a log when the timesheet is linked to its assignment, or has no links at all (legacy)", () => {
        const sql = timesheetCoversAssignmentSql("t", "l.assignmentId");
        expect(sql).toMatch(/NOT EXISTS \(SELECT 1 FROM `timesheet_assignments` cov0 WHERE cov0\.timesheetId = t\.id\)/);
        expect(sql).toMatch(/cov1\.timesheetId = t\.id AND cov1\.assignmentId = l\.assignmentId/);
    });
    it("accepts a bind placeholder for the assignment", () => {
        expect(timesheetCoversAssignmentSql("t", "?")).toMatch(/cov1\.assignmentId = \?/);
    });
});
