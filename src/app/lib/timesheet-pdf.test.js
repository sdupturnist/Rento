import { describe, it, expect } from "vitest";
import { buildDetailedRows } from "./timesheet-pdf";

describe("timesheet-pdf - buildDetailedRows", () => {
    it("legacy behavior unchanged: pairs a VEHICLE line with its OPERATOR line into one detailed row", () => {
        const lines = [
            { blockType: "VEHICLE", date: "2026-07-18", vehicleId: 1, operatorId: null, assignmentBlockId: 101, regularHours: 8, overtimeHours: 0, holidayHours: 0, resourceNameSnapshot: "V-1234" },
            { blockType: "OPERATOR", date: "2026-07-18", vehicleId: 1, operatorId: 5, assignmentBlockId: 101, regularHours: 8, overtimeHours: 0, holidayHours: 0, resourceNameSnapshot: "Ali" },
        ];
        const rows = buildDetailedRows(lines);
        expect(rows).toHaveLength(1);
        expect(rows[0].operatorName).toBe("Ali");
        expect(rows[0].vehicleId).toBe(1);
    });

    it("two same-day, same-vehicle timed shifts (different assignmentBlockId) produce two separate rows, not one overwriting the other", () => {
        const lines = [
            { blockType: "VEHICLE", date: "2026-07-18", vehicleId: 1, operatorId: null, assignmentBlockId: 101, regularHours: 6, overtimeHours: 0, holidayHours: 0, resourceNameSnapshot: "V-1234 [06:00–12:00]" },
            { blockType: "OPERATOR", date: "2026-07-18", vehicleId: 1, operatorId: 5, assignmentBlockId: 101, regularHours: 6, overtimeHours: 0, holidayHours: 0, resourceNameSnapshot: "Ali [06:00–12:00]" },
            { blockType: "VEHICLE", date: "2026-07-18", vehicleId: 1, operatorId: null, assignmentBlockId: 102, regularHours: 6, overtimeHours: 0, holidayHours: 0, resourceNameSnapshot: "V-1234 [18:00–00:00]" },
            { blockType: "OPERATOR", date: "2026-07-18", vehicleId: 1, operatorId: 6, assignmentBlockId: 102, regularHours: 6, overtimeHours: 0, holidayHours: 0, resourceNameSnapshot: "Bilal [18:00–00:00]" },
        ];
        const rows = buildDetailedRows(lines);

        // Before the fix this collapsed to 1 row (the second VEHICLE Map.set overwrote the first),
        // silently dropping the 06:00 shift's vehicle row entirely.
        expect(rows).toHaveLength(2);

        const morningRow = rows.find(r => r.assignmentBlockId === 101);
        const eveningRow = rows.find(r => r.assignmentBlockId === 102);
        expect(morningRow).toBeTruthy();
        expect(eveningRow).toBeTruthy();

        // Each vehicle row must pair with ITS OWN shift's operator, not the other shift's.
        expect(morningRow.operatorName).toBe("Ali [06:00–12:00]");
        expect(eveningRow.operatorName).toBe("Bilal [18:00–00:00]");

        // Each row also carries its own shift time range for display, read back off
        // the (vehicle) resourceNameSnapshot's shift suffix.
        expect(morningRow._shiftLabel).toBe("06:00–12:00");
        expect(eveningRow._shiftLabel).toBe("18:00–00:00");
    });

    it("carries the VEHICLE line's billedHours through the VEHICLE+OPERATOR merge, untouched by the operator's regularHours overwrite", () => {
        const lines = [
            { blockType: "VEHICLE", date: "2026-07-18", vehicleId: 1, operatorId: null, assignmentBlockId: 101, regularHours: 6, overtimeHours: 0, holidayHours: 0, totalHours: 6, billedHours: 8, resourceNameSnapshot: "V-1234" },
            { blockType: "OPERATOR", date: "2026-07-18", vehicleId: 1, operatorId: 5, assignmentBlockId: 101, regularHours: 6, overtimeHours: 0, holidayHours: 0, resourceNameSnapshot: "Ali" },
        ];
        const rows = buildDetailedRows(lines);
        expect(rows).toHaveLength(1);
        // regularHours is overwritten by the operator's own value (unchanged behavior)...
        expect(rows[0].regularHours).toBe(6);
        // ...but billedHours (VEHICLE-only) and totalHours (the vehicle's own stored value)
        // both survive the merge untouched — proving billedHours isn't clobbered by, or
        // conflated with, the operator's hours.
        expect(rows[0].billedHours).toBe(8);
        expect(rows[0].totalHours).toBe(6);
    });

    it("legacy same-vehicle rows without assignmentBlockId still key identically to before (no regression for old data)", () => {
        const lines = [
            { blockType: "VEHICLE", date: "2026-07-18", vehicleId: 1, operatorId: null, regularHours: 8, overtimeHours: 0, holidayHours: 0, resourceNameSnapshot: "V-1234" },
            { blockType: "OPERATOR", date: "2026-07-18", vehicleId: 1, operatorId: 5, regularHours: 8, overtimeHours: 0, holidayHours: 0, resourceNameSnapshot: "Ali" },
        ];
        const rows = buildDetailedRows(lines);
        expect(rows).toHaveLength(1);
        expect(rows[0].operatorName).toBe("Ali");
    });
});
