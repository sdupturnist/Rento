import { describe, it, expect } from "vitest";
import { aggregateLogsIntoLines } from "./timesheet-helpers";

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

        // Operator: 10 regular + 2 overtime.
        // Cost = 10 * 50 + 2 * 50 * 1.5 = 500 + 150 = 650.
        expect(operator.regularHours).toBe(10);
        expect(operator.overtimeHours).toBe(2);
        expect(operator.calculatedAmount).toBe(650);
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
});
