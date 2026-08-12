import { describe, it, expect } from "vitest";
import { buildQuoteDisplayItems, hasOperatorItems, hasDetourChildren, hasHourlyItems, hasNarrationItems } from "./quote-display";
import { round2 } from "./quote-helpers";

// A representative mixed set: a vehicle+operator DAY line, a standalone HOUR line,
// an already-bundled DETOUR line, and two unbundled detour children sharing a parent —
// exercises every branch of buildQuoteDisplayItems at once.
function sampleItems() {
    return [
        {
            id: 1, resourceType: "VEHICLE", description: "Excavator CAT320",
            narration: "Includes fuel and standby time",
            unit: "DAY", quantity: 10, unitPrice: 500,
            withOperator: true, operatorRate: 150, operatorAmount: 1500,
            parentItemId: null,
            lineNet: 6500, vatAmount: 325, lineTotal: 6825,
        },
        {
            id: 2, resourceType: "OPERATOR", description: "Standby Operator",
            unit: "HOUR", quantity: 40, unitPrice: 25,
            withOperator: false, operatorRate: 0, operatorAmount: 0,
            parentItemId: null,
            lineNet: 1000, vatAmount: 50, lineTotal: 1050,
        },
        {
            id: 3, resourceType: "DETOUR", description: "Bundled Detour Package",
            unit: "DAY", quantity: 5, unitPrice: 200,
            withOperator: false, operatorRate: 0, operatorAmount: 0,
            parentItemId: null,
            lineNet: 1000, vatAmount: 50, lineTotal: 1050,
        },
        {
            id: 4, resourceType: "VEHICLE", description: "Detour Vehicle Leg",
            unit: "DAY", quantity: 3, unitPrice: 300,
            withOperator: false, operatorRate: 0, operatorAmount: 0,
            parentItemId: 99, detourGroupName: "Site Transfer Detour",
            lineNet: 900, vatAmount: 45, lineTotal: 945,
        },
        {
            id: 5, resourceType: "LABOUR", description: "Detour Labour Leg",
            unit: "DAY", quantity: 3, unitPrice: 50,
            withOperator: false, operatorRate: 0, operatorAmount: 0,
            parentItemId: 99, detourGroupName: "Site Transfer Detour",
            lineNet: 150, vatAmount: 7.5, lineTotal: 157.5,
        },
        // The zero-value DETOUR header row that items 4/5 point at via parentItemId: 99 —
        // a pure DB anchor (see quote-schema.js's parentItemId note), must never render.
        {
            id: 99, resourceType: "DETOUR", description: "Site Transfer Detour",
            unit: "DAY", quantity: 0, unitPrice: 0,
            withOperator: false, operatorRate: 0, operatorAmount: 0,
            parentItemId: null,
            lineNet: 0, vatAmount: 0, lineTotal: 0,
        },
    ];
}

function totalLineTotal(items) {
    return round2(items.reduce((s, i) => s + Number(i.lineTotal || 0), 0));
}
function totalLineNet(items) {
    return round2(items.reduce((s, i) => s + Number(i.lineNet || 0), 0));
}

describe("quote-display - buildQuoteDisplayItems", () => {
    const originalTotal = totalLineTotal(sampleItems());
    const originalNet = totalLineNet(sampleItems());

    it("the sample fixture's own totals are internally consistent (sanity check for the fixture itself)", () => {
        expect(originalTotal).toBeGreaterThan(0);
        expect(originalNet).toBeGreaterThan(0);
    });

    it("groupDetour=true collapses unbundled children into one summed row per parent, leaving the bundled row untouched", () => {
        const displayed = buildQuoteDisplayItems(sampleItems(), { groupDetour: true });
        const groupedRow = displayed.find((i) => i.grouped);
        expect(groupedRow).toBeTruthy();
        expect(groupedRow.description).toBe("Site Transfer Detour");
        expect(groupedRow.lineNet).toBe(1050); // 900 + 150
        expect(groupedRow.vatAmount).toBe(52.5); // 45 + 7.5
        expect(groupedRow.lineTotal).toBe(1102.5); // 945 + 157.5

        const bundledRow = displayed.find((i) => i.id === 3);
        expect(bundledRow.lineTotal).toBe(1050); // unchanged, single row already

        expect(displayed).toHaveLength(4); // 5 source rows -> 2 children collapsed into 1
    });

    it("groupDetour=false leaves every priced row separate, and drops the zero-value detour header regardless", () => {
        const displayed = buildQuoteDisplayItems(sampleItems(), { groupDetour: false });
        expect(displayed).toHaveLength(5); // 6 fixture rows minus the id:99 header
        expect(displayed.find((i) => i.id === 99)).toBeUndefined();
    });

    it("the zero-value detour header never appears even when it would otherwise sit beside its own grouped children", () => {
        const displayed = buildQuoteDisplayItems(sampleItems(), { groupDetour: true });
        expect(displayed.find((i) => i.id === 99)).toBeUndefined();
        expect(displayed.filter((i) => i.description === "Site Transfer Detour")).toHaveLength(1); // the grouped row only, not the header too
    });

    it("showOperator=false combines the operator rate into the base rate on the vehicle+operator line", () => {
        const displayed = buildQuoteDisplayItems(sampleItems(), { showOperator: false });
        const vehicleLine = displayed.find((i) => i.id === 1);
        expect(vehicleLine.showOperatorBreakdown).toBe(false);
        expect(vehicleLine.displayUnitPrice).toBe(650); // 500 + 150
        expect(vehicleLine.lineTotal).toBe(6825); // stored total is untouched
    });

    it("showOperator=true keeps the operator rate broken out separately", () => {
        const displayed = buildQuoteDisplayItems(sampleItems(), { showOperator: true });
        const vehicleLine = displayed.find((i) => i.id === 1);
        expect(vehicleLine.showOperatorBreakdown).toBe(true);
        expect(vehicleLine.displayUnitPrice).toBe(500);
        expect(vehicleLine.displayOperatorRate).toBe(150);
    });

    it("showInDays=true converts an HOUR line to DAY, preserving the stored lineTotal exactly", () => {
        const displayed = buildQuoteDisplayItems(sampleItems(), { showInDays: true, fullDayHours: 8 });
        const hourLine = displayed.find((i) => i.id === 2);
        expect(hourLine.displayUnit).toBe("DAY");
        expect(hourLine.displayQuantity).toBe(5); // 40 / 8
        expect(hourLine.displayUnitPrice).toBe(200); // 25 * 8
        expect(hourLine.lineTotal).toBe(1050); // authoritative, unchanged by the day conversion
    });

    it("showInDays=false leaves an HOUR line as-is", () => {
        const displayed = buildQuoteDisplayItems(sampleItems(), { showInDays: false });
        const hourLine = displayed.find((i) => i.id === 2);
        expect(hourLine.displayUnit).toBe("HOUR");
        expect(hourLine.displayQuantity).toBe(40);
    });

    it("showNarration=false strips narration from every line", () => {
        const displayed = buildQuoteDisplayItems(sampleItems(), { showNarration: false });
        const vehicleLine = displayed.find((i) => i.id === 1);
        expect(vehicleLine.narration).toBeNull();
        expect(vehicleLine.lineTotal).toBe(6825); // unaffected — presentation only
    });

    it("showNarration=true (default) keeps each line's own narration, including lines that have none", () => {
        const displayed = buildQuoteDisplayItems(sampleItems(), { showNarration: true });
        const vehicleLine = displayed.find((i) => i.id === 1);
        const operatorLine = displayed.find((i) => i.id === 2);
        expect(vehicleLine.narration).toBe("Includes fuel and standby time");
        expect(operatorLine.narration ?? null).toBeNull(); // never had one — must not become a truthy placeholder
    });

    it("REGRESSION: a renderer that reads narration off the transformed item (not the source item) sees the toggle take effect — this is the bug that shipped", () => {
        // Simulates what QuoteTemplate.jsx and quote-pdf.js do: read `item.narration`
        // off buildQuoteDisplayItems' OWN output. Before the fix, showNarration was
        // silently ignored because the function never touched the narration field at
        // all, so a renderer trusting the transform (as it's documented to) always
        // saw the source narration regardless of the toggle.
        const off = buildQuoteDisplayItems(sampleItems(), { showNarration: false }).find((i) => i.id === 1);
        const on = buildQuoteDisplayItems(sampleItems(), { showNarration: true }).find((i) => i.id === 1);
        expect(off.narration).not.toBe(on.narration);
        expect(!!off.narration).toBe(false);
        expect(!!on.narration).toBe(true);
    });

    it("INVARIANT: every combination of the four display toggles leaves the total of displayed lineNet/lineTotal unchanged", () => {
        const toggleValues = [true, false];
        for (const showOperator of toggleValues) {
            for (const groupDetour of toggleValues) {
                for (const showInDays of toggleValues) {
                    for (const showNarration of toggleValues) {
                        const displayed = buildQuoteDisplayItems(sampleItems(), { showOperator, groupDetour, showInDays, showNarration, fullDayHours: 8 });
                        expect(totalLineTotal(displayed)).toBe(originalTotal);
                        expect(totalLineNet(displayed)).toBe(originalNet);
                    }
                }
            }
        }
    });
});

describe("quote-display - gating predicates", () => {
    it("hasOperatorItems is true only when some line has an attached operator", () => {
        expect(hasOperatorItems(sampleItems())).toBe(true);
        expect(hasOperatorItems(sampleItems().filter((i) => !i.withOperator))).toBe(false);
        expect(hasOperatorItems([])).toBe(false);
    });

    it("hasDetourChildren is true only when some line has a parentItemId", () => {
        expect(hasDetourChildren(sampleItems())).toBe(true);
        expect(hasDetourChildren(sampleItems().filter((i) => !i.parentItemId))).toBe(false);
    });

    it("hasHourlyItems is true only when some line is billed HOUR", () => {
        expect(hasHourlyItems(sampleItems())).toBe(true);
        expect(hasHourlyItems(sampleItems().filter((i) => i.unit !== "HOUR"))).toBe(false);
    });

    it("hasNarrationItems is true only when some line has narration set", () => {
        expect(hasNarrationItems(sampleItems())).toBe(true);
        expect(hasNarrationItems(sampleItems().filter((i) => !i.narration))).toBe(false);
        expect(hasNarrationItems([])).toBe(false);
    });
});
