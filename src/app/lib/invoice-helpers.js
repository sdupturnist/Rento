import { dbTenant } from "@/app/lib/db";
import { effectiveRentType, monthlyDivisor, normalizeMonthlyRateBasis } from "@/app/lib/rent-type-snapshot";
import { positiveFullDayHours } from "@/app/lib/hour-split";

function cleanDescription(desc) {
    if (!desc) return "";
    return desc
        .replace(/\s*\(Dry Rent\)/gi, "")
        .replace(/\s*\(\d+(?:\.\d+)?\s*Days?\)/gi, "")
        .replace(/\s*\(.*?\bDays?\b\)/gi, "")
        .trim();
}

// Pure (client-safe) — lives in invoice-totals.js so InvoiceForm.jsx can share the exact same formula.
export { computeInvoiceItemTotal } from "@/app/lib/invoice-totals";

/**
 * Fetches every timesheet_lines row for the given timesheet id(s) and groups them into
 * invoice-ready line items — one row per resource (vehicle/operator/material/labour) per
 * distinct rate, or one row per bundle-billed detour. Shared by api/invoices/route.js's
 * "no body.items" branch and api/invoices/preview/route.js's GET, which used to each carry
 * their own copy of this ~200-line aggregation independently.
 *
 * Passing MULTIPLE timesheetIds (an invoice covering several approved timesheets at once,
 * same customer+project) works with no special-casing: grouping keys are already per-resource
 * (+ per-rate, so a rate change still starts a new line correctly), never per-timesheet, so
 * lines from different timesheets for the same vehicle/operator/rate simply accumulate into
 * the same group — exactly as if they'd all been on one longer timesheet. Each line's own
 * calculatedAmount (already day-rate-floored per day by aggregateLogsIntoLines) is summed
 * regardless of which timesheet it came from, so combining periods is cost-neutral.
 */
export async function fetchAndAggregateTimesheetLines(timesheetIds, { fullDayHours: rawFullDayHours, overtimeMultiplier, holidayMultiplier, monthlyRateBasis: rawMonthlyRateBasis }) {
    const monthlyRateBasis = normalizeMonthlyRateBasis(rawMonthlyRateBasis);
    const fullDayHours = positiveFullDayHours(rawFullDayHours); // a stored 0/NaN must not give Infinity prices
    const ids = Array.isArray(timesheetIds) ? timesheetIds : [timesheetIds];
    const placeholders = ids.map(() => "?").join(",");
    const [lines] = await dbTenant(`
        SELECT l.*,
               v.vehicleCode, vt.name as vehicleTypeName, v.baseRentType, v.baseRentAmount as vehicleBaseRent,
               o.name as operatorName, o.operatorCode, o.hourlyRate as operatorHourlyRate,
               mat.name as materialName,
               lab.labourType as labourTypeName, lab.hourlyRate as labourHourlyRate,
               ab.bundleBilling as liveBundleBilling, ab.bundlePrice as liveBundlePrice, dst.name as detourTemplateName, dst.bundleCostPerDay
        FROM \`timesheet_lines\` l
        LEFT JOIN \`vehicles\` v ON l.vehicleId = v.id
        LEFT JOIN \`vehicle_types\` vt ON v.typeId = vt.id
        LEFT JOIN \`operators\` o ON l.operatorId = o.id
        LEFT JOIN \`materials\` mat ON mat.id = l.materialId
        LEFT JOIN \`labours\` lab ON lab.id = l.labourTypeId
        LEFT JOIN \`assignment_blocks\` ab ON ab.id = l.detourBlockId
        LEFT JOIN \`detour_service_templates\` dst ON dst.id = ab.detourTemplateId
        WHERE l.timesheetId IN (${placeholders})
        ORDER BY l.date ASC
    `, ids);

    const groups = {};
    for (const line of lines) {
        const bt = line.blockType || "VEHICLE";
        // Bundle billing/price are frozen on the line at timesheet generation; only a legacy line
        // (NULL snapshot) falls back to the live block/template.
        const bundleBilling = line.bundleBillingSnapshot != null ? !!line.bundleBillingSnapshot : !!line.liveBundleBilling;
        const lineBundlePrice = line.bundlePriceSnapshot != null ? Number(line.bundlePriceSnapshot)
            : (line.liveBundlePrice != null ? Number(line.liveBundlePrice) : (line.bundleCostPerDay != null ? Number(line.bundleCostPerDay) : 0));
        const isBundled = line.detourBlockId && bundleBilling;

        // A group's unitPrice/baseRentType are only ever taken from the FIRST line seen for
        // that key (below) — folding rateSnapshot into VEHICLE/OPERATOR keys means a mid-period
        // (or cross-timesheet) rate change starts a new group instead of silently averaging a
        // blended total against a stale unitPrice.
        const rateKey = line.rateSnapshot != null ? Number(line.rateSnapshot) : "null";
        // Unit the VEHICLE rate is expressed in: the line's own rentTypeSnapshot (carried from the
        // time logs), else the vehicle's CURRENT baseRentType for lines that predate the column.
        const lineRentType = effectiveRentType({ rateSnapshot: line.rateSnapshot, rentTypeSnapshot: line.rentTypeSnapshot, currentRentType: line.baseRentType });
        let key, description;
        if (isBundled) {
            key = `BUNDLE-${line.detourBlockId}-${lineBundlePrice}`;
            description = line.detourTemplateName || "Detour Service";
        } else if (bt === "VEHICLE" || !line.blockType) {
            const vc = line.vehicleCode || line.resourceNameSnapshot || "N/A";
            key = `V-${line.vehicleId || vc}-${rateKey}-${lineRentType || ""}`;
            description = `${line.vehicleTypeName || "Vehicle"} - ${vc}`;
        } else if (bt === "OPERATOR") {
            key = `OP-${line.operatorId}-${rateKey}`;
            description = `Operator: ${line.operatorName || line.resourceNameSnapshot || "N/A"}`;
        } else if (bt === "MATERIAL") {
            // The rate is part of the key: a mid-timesheet price change gets its own invoice line.
            key = `MAT-${line.materialId}-${rateKey}`;
            description = `Material: ${line.materialName || line.resourceNameSnapshot || "N/A"}`;
        } else if (bt === "LABOUR" && line.labourMode === "PERSON") {
            // Person-mode labour: one line per person per rate, hours-based like OP-.
            key = `LABP-${line.labourTypeId}-${rateKey}`;
            description = `Labour: ${line.labourTypeName || line.resourceNameSnapshot || "N/A"}`;
        } else if (bt === "LABOUR") {
            key = `LAB-${line.labourTypeId}-${rateKey}`;
            description = `Labour: ${line.labourTypeName || line.resourceNameSnapshot || "N/A"}`;
        } else {
            key = `OTHER-${line.id}`;
            description = line.resourceNameSnapshot || "Unknown";
        }

        if (!groups[key]) {
            groups[key] = {
                description,
                blockType: isBundled ? "BUNDLE" : bt,
                vehicleId: (bt === "VEHICLE" || bt === "OPERATOR") ? (line.vehicleId || null) : null,
                detourBlockId: (!isBundled && line.detourBlockId) ? line.detourBlockId : null,
                // baseRentType only means anything for VEHICLE dry-rent billing. An OPERATOR
                // line's join still carries the paired vehicle's baseRentType (they share
                // vehicleId) — don't let that leak in, or the "bill at least a full day"
                // DAILY-rate protection below ends up inflating the operator's regular hours too.
                baseRentType: bt === "VEHICLE" ? (lineRentType || null) : null,
                // Preserve a genuinely-NULL rateSnapshot as null (not 0) — the fallbackRate
                // lookup below only fires on `g.rateSnapshot != null ? ... : fallbackRate`, and
                // `0 != null` is true, so coercing NULL to 0 here would make that fallback
                // unreachable and silently zero the whole line's unitPrice.
                rateSnapshot: line.rateSnapshot != null ? Number(line.rateSnapshot) : null,
                vehicleBaseRent: Number(line.vehicleBaseRent || 0),
                operatorHourlyRate: Number(line.operatorHourlyRate || 0),
                labourHourlyRate: Number(line.labourHourlyRate || 0),
                labourMode: bt === "LABOUR" ? (line.labourMode === "PERSON" ? "PERSON" : "QUANTITY") : null,
                bundlePrice: lineBundlePrice,
                regularHours: 0, overtimeHours: 0, holidayHours: 0, billedHours: 0,
                quantity: 0,
                totalAmount: 0,
                dates: new Set(),
            };
        } else if (bt === "VEHICLE" && lineRentType === "DAILY") {
            groups[key].baseRentType = "DAILY";
        }

        const g = groups[key];
        g.regularHours += Number(line.regularHours || 0);
        g.overtimeHours += Number(line.overtimeHours || 0);
        g.holidayHours += Number(line.holidayHours || 0);
        // VEHICLE-only: the day-rate-floored hours actually billed for, alongside the real
        // actual-hours sums above. Fallback covers pre-v2.12.0 legacy rows (billedHours never
        // computed for them): regularHours alone drops a VEHICLE holiday line's hours entirely,
        // since aggregateLogsIntoLines puts a holiday day's worked hours into holidayHours and
        // zeroes regularHours — sum all three actual-hours columns instead.
        if (bt === "VEHICLE" || !line.blockType) {
            g.billedHours += (line.billedHours != null
                ? Number(line.billedHours)
                : Number(line.regularHours || 0) + Number(line.overtimeHours || 0) + Number(line.holidayHours || 0));
        }
        g.quantity += Number(line.quantity || 0);
        g.totalAmount += Number(line.calculatedAmount || 0);

        const dVal = new Date(line.date);
        const dateStr = !isNaN(dVal.getTime())
            ? `${dVal.getFullYear()}-${String(dVal.getMonth() + 1).padStart(2, '0')}-${String(dVal.getDate()).padStart(2, '0')}`
            : "";
        if (dateStr) g.dates.add(dateStr);
    }

    const invoiceItemsData = [];
    let totalInvoiceAmount = 0;

    for (const key in groups) {
        const g = groups[key];
        const bt = g.blockType;
        const daysCount = g.dates.size;
        const fallbackRate = bt === "VEHICLE" ? g.vehicleBaseRent : (bt === "OPERATOR" ? g.operatorHourlyRate : (bt === "LABOUR" && g.labourMode === "PERSON" ? g.labourHourlyRate : 0));
        const basePrice = g.rateSnapshot != null ? Number(g.rateSnapshot) : fallbackRate;
        const desc = cleanDescription(g.description);

        if (bt === "BUNDLE") {
            const days = daysCount > 0 ? daysCount : 1;
            const price = g.bundlePrice;
            const total = days * price;
            invoiceItemsData.push({
                description: desc, blockType: bt, vehicleId: g.vehicleId, detourBlockId: g.detourBlockId,
                quantity: 1, days: days,
                unitPrice: parseFloat(price.toFixed(4)), total: parseFloat(total.toFixed(4)),
                regularHours: 0, overtimeHours: 0, holidayHours: 0,
            });
            totalInvoiceAmount += total;
        } else if (bt === "LABOUR" && g.labourMode === "PERSON") {
            // Person labour = operator maths: reg/OT/holiday hours x rate (OT already folded
            // into regular on the timesheet when the OT switch was off at generation).
            const days = daysCount > 0 ? daysCount : 1;
            const unitPrice = basePrice;
            const qty = g.regularHours + g.overtimeHours + g.holidayHours;
            const total = g.regularHours * unitPrice
                + g.overtimeHours * unitPrice * overtimeMultiplier
                + g.holidayHours * unitPrice * holidayMultiplier;
            invoiceItemsData.push({
                description: desc, blockType: bt, labourMode: "PERSON", vehicleId: g.vehicleId, detourBlockId: g.detourBlockId,
                quantity: parseFloat(qty.toFixed(4)), days: days,
                unitPrice: parseFloat(unitPrice.toFixed(4)), total: parseFloat(total.toFixed(4)),
                regularHours: g.regularHours, overtimeHours: g.overtimeHours, holidayHours: g.holidayHours,
            });
            totalInvoiceAmount += total;
        } else if (bt === "MATERIAL" || bt === "LABOUR") {
            const days = daysCount > 0 ? daysCount : 1;
            const qty = days > 0 ? g.quantity / days : g.quantity || 1;
            // Total = the sum of the stored line amounts (never re-multiplied from the averaged qty);
            // a legacy NULL-rate line derives its unit price from that total instead of showing 0.
            const total = g.totalAmount;
            const price = g.rateSnapshot != null ? basePrice : (qty * days > 0 ? total / (qty * days) : 0);
            invoiceItemsData.push({
                description: desc, blockType: bt, labourMode: bt === "LABOUR" ? "QUANTITY" : undefined, vehicleId: g.vehicleId, detourBlockId: g.detourBlockId,
                quantity: parseFloat(qty.toFixed(4)), days: days,
                unitPrice: parseFloat(price.toFixed(4)), total: parseFloat(total.toFixed(4)),
                regularHours: 0, overtimeHours: 0, holidayHours: 0,
            });
            totalInvoiceAmount += total;
        } else if (bt === "VEHICLE") {
            const days = daysCount > 0 ? daysCount : 1;
            const qty = g.regularHours + g.overtimeHours + g.holidayHours;
            let unitPrice;
            if (g.baseRentType === "DAILY") unitPrice = basePrice / fullDayHours;
            else if (g.baseRentType === "MONTHLY") {
                // FIXED_30: rate / 30; CALENDAR_MONTH: the divisor differs per day, so show the
                // effective hourly price (total / billed hours) - the total itself stays the sum of the daily amounts.
                unitPrice = monthlyRateBasis === "CALENDAR_MONTH" && g.billedHours > 0
                    ? g.totalAmount / g.billedHours
                    : basePrice / monthlyDivisor(monthlyRateBasis, [...g.dates].sort()[0]) / fullDayHours;
            } else unitPrice = basePrice;
            // Use g.totalAmount (the sum of each day's own calculatedAmount, already computed
            // per-day by aggregateLogsIntoLines) rather than re-deriving it from a whole-group
            // regularHours floor here — a single floor across the whole period silently drops
            // overage on uneven-hours days.
            const total = g.totalAmount;
            invoiceItemsData.push({
                description: desc, blockType: bt, vehicleId: g.vehicleId, detourBlockId: g.detourBlockId,
                quantity: parseFloat(qty.toFixed(4)), days: days,
                unitPrice: parseFloat(unitPrice.toFixed(4)), total: parseFloat(total.toFixed(4)),
                regularHours: g.regularHours, overtimeHours: g.overtimeHours, holidayHours: g.holidayHours,
                billedHours: parseFloat(g.billedHours.toFixed(4)),
            });
            totalInvoiceAmount += total;
        } else if (bt === "OPERATOR") {
            const days = daysCount > 0 ? daysCount : 1;
            const unitPrice = basePrice;
            const regularHours = g.baseRentType === "DAILY" ? Math.max(g.regularHours, days * fullDayHours) : g.regularHours;
            const qty = regularHours + g.overtimeHours + g.holidayHours;
            const regTotal = regularHours * unitPrice;
            const otTotal = g.overtimeHours * unitPrice * overtimeMultiplier;
            const holTotal = g.holidayHours * unitPrice * holidayMultiplier;
            const total = regTotal + otTotal + holTotal;
            invoiceItemsData.push({
                description: desc, blockType: bt, vehicleId: g.vehicleId, detourBlockId: g.detourBlockId,
                quantity: parseFloat(qty.toFixed(4)), days: days,
                unitPrice: parseFloat(unitPrice.toFixed(4)), total: parseFloat(total.toFixed(4)),
                regularHours: regularHours, overtimeHours: g.overtimeHours, holidayHours: g.holidayHours,
            });
            totalInvoiceAmount += total;
        } else {
            const qty = g.quantity || 1;
            const days = daysCount > 0 ? daysCount : 1;
            invoiceItemsData.push({
                description: desc, blockType: bt, vehicleId: g.vehicleId, detourBlockId: g.detourBlockId,
                quantity: parseFloat(qty.toFixed(4)), days: days,
                unitPrice: parseFloat((g.totalAmount / qty).toFixed(4)), total: g.totalAmount,
                regularHours: g.regularHours, overtimeHours: g.overtimeHours, holidayHours: g.holidayHours,
            });
            totalInvoiceAmount += g.totalAmount;
        }
    }

    return { invoiceItemsData, totalInvoiceAmount };
}

/**
 * Fetch invoice_items enriched with the current vehicleCode and detour template
 * name (via vehicleId / detourBlockId), for PDF grouping (vehicle+operator merge,
 * group-by-detour). Used by: invoices/[id]/route.js, invoices/[id]/send/route.js,
 * invoices/route.js (sendInvoiceNotification), invoices/[id]/page.jsx.
 */
export async function fetchInvoiceItems(invoiceId) {
    const [items] = await dbTenant(`
        SELECT ii.*, v.vehicleCode, dst.name as detourTemplateName
        FROM \`invoice_items\` ii
        LEFT JOIN \`vehicles\` v ON v.id = ii.vehicleId
        LEFT JOIN \`assignment_blocks\` ab ON ab.id = ii.detourBlockId
        LEFT JOIN \`detour_service_templates\` dst ON dst.id = ab.detourTemplateId
        WHERE ii.invoiceId = ?
        ORDER BY ii.id ASC
    `, [invoiceId]);
    return items || [];
}
