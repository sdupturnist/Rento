import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { z } from "zod";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { differenceInDays, max, min, format } from "date-fns";
import { ensureTimesheetLineColumns } from "@/app/lib/timesheet-line-columns";

function cleanDescription(desc) {
    if (!desc) return "";
    return desc
        .replace(/\s*\(Dry Rent\)/gi, "")
        .replace(/\s*\(\d+(?:\.\d+)?\s*Days?\)/gi, "")
        .replace(/\s*\(.*?\bDays?\b\)/gi, "")
        .trim();
}

export async function GET(request) {
    const session = await verifySession();
    const canView = session ? await verifySessionPermission(session, "Invoices", "View") : false;
    const canEdit = session ? await verifySessionPermission(session, "Invoices", "Edit") : false;
    if (!session || (!canView && !canEdit)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const { searchParams } = new URL(request.url);
        const timesheetId = searchParams.get("timesheetId");
        if (!timesheetId) {
            return NextResponse.json({ error: "timesheetId is required" }, { status: 400 });
        }

        await ensureTimesheetLineColumns();

        // Fetch Timesheet
        const [timesheetRows] = await dbTenant(`
            SELECT t.*, 
                   c.companyName as customer_companyName, 
                   c.email as customer_email,
                   c.address as customer_address,
                   c.phone as customer_phone,
                   c.phoneCountryCode as customer_phoneCountryCode,
                   c.trn as customer_trn,
                   p.name as project_name,
                   p.lpoNumber as project_lpoNumber,
                   p.lpoAttachmentPath as project_lpoAttachmentPath,
                   p.lpoAttachmentName as project_lpoAttachmentName,
                   p.fullDayHours as project_fullDayHours
            FROM \`timesheets\` t
            LEFT JOIN \`customers\` c ON t.customerId = c.id
            LEFT JOIN \`projects\` p ON p.id = t.projectId
            WHERE t.id = ?
        `, [timesheetId]);
        const timesheet = timesheetRows[0];

        if (!timesheet) {
            return NextResponse.json({ error: "Timesheet not found" }, { status: 404 });
        }

        // Fetch Timesheet Lines
        const [lines] = await dbTenant(`
            SELECT l.*,
                   v.vehicleCode, vt.name as vehicleTypeName, v.baseRentType, v.baseRentAmount as vehicleBaseRent,
                   o.name as operatorName, o.operatorCode, o.hourlyRate as operatorHourlyRate,
                   mat.name as materialName,
                   lab.labourType as labourTypeName,
                   ab.bundleBilling, ab.bundlePrice, dst.name as detourTemplateName, dst.bundleCostPerDay
            FROM \`timesheet_lines\` l
            LEFT JOIN \`vehicles\` v ON l.vehicleId = v.id
            LEFT JOIN \`vehicle_types\` vt ON v.typeId = vt.id
            LEFT JOIN \`operators\` o ON l.operatorId = o.id
            LEFT JOIN \`materials\` mat ON mat.id = l.materialId
            LEFT JOIN \`labours\` lab ON lab.id = l.labourTypeId
            LEFT JOIN \`assignment_blocks\` ab ON ab.id = l.detourBlockId
            LEFT JOIN \`detour_service_templates\` dst ON dst.id = ab.detourTemplateId
            WHERE l.timesheetId = ?
            ORDER BY l.date ASC
        `, [timesheetId]);

        // Fetch Company Settings
        const [settingsRows] = await dbTenant("SELECT enableVat, vatPercentage, fullDayHours FROM `company_settings` LIMIT 1");
        const companySettings = settingsRows[0];
        let fullDayHours = Number(companySettings?.fullDayHours || 8);
        if (timesheet.project_fullDayHours !== null && timesheet.project_fullDayHours !== undefined) {
            fullDayHours = Number(timesheet.project_fullDayHours);
        }

        const items = [];
        let totalInvoiceAmount = 0;
        const groups = {};
        const overtimeMultiplier = Number(timesheet.overtimeMultiplier || 1.5);
        const holidayMultiplier = Number(timesheet.holidayMultiplier || 2.0);

        for (const line of lines) {
            const bt = line.blockType || "VEHICLE";
            const isBundled = line.detourBlockId && line.bundleBilling;

            // A group's unitPrice/baseRentType are only ever taken from the FIRST line seen for
            // that key (below) — folding rateSnapshot into VEHICLE/OPERATOR keys means a
            // mid-period rate change starts a new group instead of silently averaging a blended
            // `total` (already correct, per-day-summed) against a stale unitPrice.
            const rateKey = line.rateSnapshot != null ? Number(line.rateSnapshot) : "null";
            let key, description;
            if (isBundled) {
                key = `BUNDLE-${line.detourBlockId}`;
                description = line.detourTemplateName || "Detour Service";
            } else if (bt === "VEHICLE" || !line.blockType) {
                const vc = line.vehicleCode || line.resourceNameSnapshot || "N/A";
                key = `V-${line.vehicleId || vc}-${rateKey}`;
                description = `${line.vehicleTypeName || "Vehicle"} - ${vc}`;
            } else if (bt === "OPERATOR") {
                key = `OP-${line.operatorId}-${rateKey}`;
                description = `Operator: ${line.operatorName || line.resourceNameSnapshot || "N/A"}`;
            } else if (bt === "MATERIAL") {
                key = `MAT-${line.materialId}`;
                description = `Material: ${line.materialName || line.resourceNameSnapshot || "N/A"}`;
            } else if (bt === "LABOUR") {
                key = `LAB-${line.labourTypeId}`;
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
                    // baseRentType only means anything for VEHICLE dry-rent billing. An
                    // OPERATOR line's join still carries the paired vehicle's baseRentType
                    // (they share vehicleId) — don't let that leak in, or the "bill at
                    // least a full day" DAILY-rate protection below ends up inflating the
                    // operator's regular hours too.
                    baseRentType: bt === "VEHICLE" ? (line.baseRentType || null) : null,
                    // Preserve a genuinely-NULL rateSnapshot as null (not 0) — the fallbackRate
                    // lookup below only fires on `g.rateSnapshot != null ? ... : fallbackRate`,
                    // and `0 != null` is true, so coercing NULL to 0 here would make that
                    // fallback unreachable and silently zero the whole line's unitPrice.
                    rateSnapshot: line.rateSnapshot != null ? Number(line.rateSnapshot) : null,
                    vehicleBaseRent: Number(line.vehicleBaseRent || 0),
                    operatorHourlyRate: Number(line.operatorHourlyRate || 0),
                    bundlePrice: line.bundlePrice != null ? Number(line.bundlePrice) : null,
                    bundleCostPerDay: Number(line.bundleCostPerDay || 0),
                    regularHours: 0, overtimeHours: 0, holidayHours: 0, billedHours: 0,
                    quantity: 0,
                    totalAmount: 0,
                    dates: new Set(),
                };
            } else {
                if (bt === "VEHICLE" && line.baseRentType === "DAILY") {
                    groups[key].baseRentType = "DAILY";
                }
            }

            const g = groups[key];
            g.regularHours += Number(line.regularHours || 0);
            g.overtimeHours += Number(line.overtimeHours || 0);
            g.holidayHours += Number(line.holidayHours || 0);
            // VEHICLE-only: the day-rate-floored hours actually billed for, alongside the
            // real actual-hours sums above. Falls back to this line's actual regularHours for
            // pre-migration legacy rows where billedHours is null/undefined, rather than
            // silently contributing 0.
            if (bt === "VEHICLE" || !line.blockType) {
                // Fallback covers pre-v2.12.0 legacy rows (billedHours never computed for
                // them): regularHours alone drops a VEHICLE holiday line's hours entirely,
                // since aggregateLogsIntoLines puts a holiday day's worked hours into
                // holidayHours and zeroes regularHours — sum all three actual-hours columns
                // instead so a legacy holiday day isn't billed as 0.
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
            if (dateStr) {
                g.dates.add(dateStr);
            }
        }

        for (const key in groups) {
            const g = groups[key];
            const bt = g.blockType;
            const daysCount = g.dates.size;

            const fallbackRate = bt === "VEHICLE" ? g.vehicleBaseRent : (bt === "OPERATOR" ? g.operatorHourlyRate : 0);
            const basePrice = g.rateSnapshot != null ? Number(g.rateSnapshot) : fallbackRate;
            const desc = cleanDescription(g.description);

            if (bt === "BUNDLE") {
                const days = daysCount > 0 ? daysCount : 1;
                const price = g.bundlePrice !== null ? g.bundlePrice : g.bundleCostPerDay;
                const total = days * price;
                items.push({
                    description: desc,
                    blockType: bt, vehicleId: g.vehicleId, detourBlockId: g.detourBlockId,
                    quantity: 1,
                    days: days,
                    unitPrice: parseFloat(price.toFixed(4)),
                    total: parseFloat(total.toFixed(4)),
                    regularHours: 0,
                    overtimeHours: 0,
                    holidayHours: 0,
                });
                totalInvoiceAmount += total;
            } else if (bt === "MATERIAL" || bt === "LABOUR") {
                const days = daysCount > 0 ? daysCount : 1;
                const qty = days > 0 ? g.quantity / days : g.quantity || 1;
                const price = basePrice;
                const total = qty * days * price;
                items.push({
                    description: desc,
                    blockType: bt, vehicleId: g.vehicleId, detourBlockId: g.detourBlockId,
                    quantity: parseFloat(qty.toFixed(4)),
                    days: days,
                    unitPrice: parseFloat(price.toFixed(4)),
                    total: parseFloat(total.toFixed(4)),
                    regularHours: 0,
                    overtimeHours: 0,
                    holidayHours: 0,
                });
                totalInvoiceAmount += total;
            } else if (bt === "VEHICLE") {
                const days = daysCount > 0 ? daysCount : 1;
                const unitPrice = g.baseRentType === "DAILY" ? basePrice / fullDayHours
                               : (g.baseRentType === "MONTHLY" ? basePrice / 30 / fullDayHours : basePrice);
                const qty = g.regularHours + g.overtimeHours + g.holidayHours;
                // Use g.totalAmount (sum of each day's own calculatedAmount, already computed
                // per-day by aggregateLogsIntoLines) rather than a whole-group regularHours
                // floor, which silently drops overage on uneven-hours days. See invoices/route.js
                // for the matching fix and full explanation.
                const total = g.totalAmount;

                items.push({
                    description: desc,
                    blockType: bt, vehicleId: g.vehicleId, detourBlockId: g.detourBlockId,
                    quantity: parseFloat(qty.toFixed(4)),
                    days: days,
                    unitPrice: parseFloat(unitPrice.toFixed(4)),
                    total: parseFloat(total.toFixed(4)),
                    regularHours: g.regularHours,
                    overtimeHours: g.overtimeHours,
                    holidayHours: g.holidayHours,
                    billedHours: parseFloat(g.billedHours.toFixed(4)),
                });
                totalInvoiceAmount += total;
            } else if (bt === "OPERATOR") {
                const days = daysCount > 0 ? daysCount : 1;
                const unitPrice = basePrice;
                const regularHours = g.baseRentType === "DAILY" ? Math.max(g.regularHours, days * fullDayHours) : g.regularHours;
                const qty = regularHours + g.overtimeHours + g.holidayHours;

                const regTotal = regularHours * unitPrice;
                const otPrice = unitPrice * overtimeMultiplier;
                const otTotal = g.overtimeHours * otPrice;
                const holPrice = unitPrice * holidayMultiplier;
                const holTotal = g.holidayHours * holPrice;
                const total = regTotal + otTotal + holTotal;

                items.push({
                    description: desc,
                    blockType: bt, vehicleId: g.vehicleId, detourBlockId: g.detourBlockId,
                    quantity: parseFloat(qty.toFixed(4)),
                    days: days,
                    unitPrice: parseFloat(unitPrice.toFixed(4)),
                    total: parseFloat(total.toFixed(4)),
                    regularHours: regularHours,
                    overtimeHours: g.overtimeHours,
                    holidayHours: g.holidayHours,
                });
                totalInvoiceAmount += total;
            } else {
                // Fallback
                const qty = g.quantity || 1;
                const days = daysCount > 0 ? daysCount : 1;
                items.push({
                    description: desc,
                    blockType: bt, vehicleId: g.vehicleId, detourBlockId: g.detourBlockId,
                    quantity: parseFloat(qty.toFixed(4)),
                    days: days,
                    unitPrice: parseFloat((g.totalAmount / qty).toFixed(4)),
                    total: g.totalAmount,
                    regularHours: g.regularHours,
                    overtimeHours: g.overtimeHours,
                    holidayHours: g.holidayHours,
                });
                totalInvoiceAmount += g.totalAmount;
            }
        }

        const useVat = !!companySettings?.enableVat;
        const vatPercentage = useVat ? (Number(companySettings?.vatPercentage) || 0) : 0;
        const subtotal = totalInvoiceAmount;
        const vatAmount = useVat ? (subtotal * vatPercentage / 100) : 0;
        const grandTotal = subtotal + vatAmount;

        const lpoNumber = timesheet.lpoNumber || timesheet.project_lpoNumber || null;
        const lpoAttachmentPath = timesheet.lpoAttachmentPath || timesheet.project_lpoAttachmentPath || null;
        const lpoAttachmentName = timesheet.lpoAttachmentName || timesheet.project_lpoAttachmentName || null;

        return NextResponse.json({
            items,
            subtotal: parseFloat(subtotal.toFixed(4)),
            vatEnabled: useVat,
            vatPercentage: vatPercentage,
            vatAmount: parseFloat(vatAmount.toFixed(4)),
            grandTotal: parseFloat(grandTotal.toFixed(4)),
            totalAmount: parseFloat(grandTotal.toFixed(4)),
            lpoNumber,
            lpoAttachmentPath,
            lpoAttachmentName,
        });
    } catch (error) {
        console.error("Failed to generate preview from timesheet:", error);
        return NextResponse.json({ error: "Failed to generate preview from timesheet" }, { status: 500 });
    }
}

const previewSchema = z.object({
    customerId: z.coerce.number(),
    projectId: z.coerce.number().optional().nullable(),
    startDate: z.string(),
    endDate: z.string(),
});


export async function POST(request) {
    // Matches the GET handler above (verifySession, not getSession) — verifySessionPermission
    // gates both anyway, but a plain getSession() also accepts a session with no `role` set,
    // which the sibling GET handler doesn't.
    const session = await verifySession();
    const canView = session ? await verifySessionPermission(session, "Invoices", "View") : false;
    const canEdit = session ? await verifySessionPermission(session, "Invoices", "Edit") : false;
    if (!session || (!canView && !canEdit)) {
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    try {
        const body = await request.json();
        const { customerId, projectId, startDate, endDate } = previewSchema.parse(body);
        const start = new Date(startDate);
        const end = new Date(endDate);

        let query = `
            SELECT a.*, p.name as projectName, p.fullDayHours as project_fullDayHours
            FROM \`assignments\` a
            LEFT JOIN \`projects\` p ON p.id = a.projectId
            WHERE a.customerId = ?
              AND (a.startDate <= ? AND a.endDate >= ?)
        `;
        const params = [customerId, end, start];
        if (projectId) {
            query += " AND a.projectId = ?";
            params.push(projectId);
        }

        const [assignments] = await dbTenant(query, params);

        let items = [];
        let totalAmount = 0;

        const [settingsRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
        const companySettings = settingsRows?.[0] || {};
        const companyFullDayHours = Number(companySettings.fullDayHours || 8);
        const overtimeMultiplier = Number(companySettings.overtimeMultiplier || 1.5);

        const [customerRows] = await dbTenant(
            `SELECT id, companyName, email, address, phone, phoneCountryCode, trn FROM \`customers\` WHERE id = ?`,
            [customerId]
        );
        const fetchedCustomer = customerRows?.[0] || null;

        let projectLpo = { lpoNumber: null, lpoAttachmentPath: null, lpoAttachmentName: null };
        if (projectId) {
            const [projRows] = await dbTenant(
                `SELECT lpoNumber, lpoAttachmentPath, lpoAttachmentName FROM \`projects\` WHERE id = ?`,
                [projectId]
            );
            if (projRows?.[0]) projectLpo = projRows[0];
        }

        let hasDetourBlocks = false;
        for (const assignment of (assignments || [])) {
            const projectFullDayHours = assignment.project_fullDayHours;
            const fullDayHours = (projectFullDayHours !== null && projectFullDayHours !== undefined)
                ? Number(projectFullDayHours)
                : companyFullDayHours;

            const [blocks] = await dbTenant(`
                SELECT b.*, 
                       v.regNo, v.baseRentAmount, v.baseRentType,
                       o.name as operatorName, o.hourlyRate,
                       mat.name as materialName, mat.costPerDay as materialCostPerDay,
                       lab.labourType as labourTypeName, lab.costPerDay as labourCostPerDay,
                       dt.name as detourTemplateName, dt.bundleCostPerDay, b.bundlePrice,
                       pb.bundleBilling as parentBundleBilling
                FROM \`assignment_blocks\` b
                LEFT JOIN \`vehicles\` v ON v.id = b.vehicleId
                LEFT JOIN \`operators\` o ON o.id = b.operatorId
                LEFT JOIN \`materials\` mat ON mat.id = b.materialId
                LEFT JOIN \`labours\` lab ON lab.id = b.labourTypeId
                LEFT JOIN \`detour_service_templates\` dt ON dt.id = b.detourTemplateId
                LEFT JOIN \`assignment_blocks\` pb ON pb.id = b.detourBlockId
                WHERE b.assignmentId = ?
            `, [assignment.id]);

            for (const block of (blocks || [])) {
                if (block.detourBlockId) hasDetourBlocks = true;
                const blockStart = new Date(block.startDate);
                const blockEnd = new Date(block.endDate);
                const effectiveStart = max([start, blockStart]);
                const effectiveEnd = min([end, blockEnd]);

                if (effectiveStart > effectiveEnd) continue;
                const days = differenceInDays(effectiveEnd, effectiveStart) + 1;
                if (days <= 0) continue;

                const bt = block.blockType || "VEHICLE";

                // Detour handling
                if (bt === "DETOUR") {
                    if (block.bundleBilling) {
                        const price = block.bundlePrice != null ? Number(block.bundlePrice) : Number(block.bundleCostPerDay || 0);
                        const total = days * price;
                        items.push({
                            description: cleanDescription(block.detourTemplateName || "Detour Service"),
                            blockType: "BUNDLE",
                            quantity: 1,
                            days: days,
                            unitPrice: parseFloat(price.toFixed(2)),
                            total: parseFloat(total.toFixed(2)),
                            regularHours: 0,
                            overtimeHours: 0,
                            holidayHours: 0,
                            details: {
                                period: `${effectiveStart.toLocaleDateString()} - ${effectiveEnd.toLocaleDateString()}`
                            }
                        });
                        totalAmount += total;
                    }
                    continue;
                }

                if (block.detourBlockId && block.parentBundleBilling) {
                    continue;
                }

                if (bt === "VEHICLE") {
                    const rentAmount = Number(block.baseRentAmount || 0);
                    // baseRentType (the unit vehicles.baseRentAmount is stored in) decides the
                    // hourly-equivalent conversion — NOT block.billingCycle, which describes how
                    // this assignment's time logs are cycled and is a different concept that can
                    // legitimately disagree with the vehicle's own rate unit.
                    const unitPrice = block.baseRentType === "DAILY" ? rentAmount / fullDayHours
                                   : (block.baseRentType === "MONTHLY" ? rentAmount / 30 / fullDayHours : rentAmount);
                    const regularHours = days * fullDayHours;
                    const overtimeHours = days * (block.plannedOvertimeHours || 0);
                    const qty = regularHours + overtimeHours;
                    const total = qty * unitPrice;
                    const vehicleDesc = cleanDescription(`${block.regNo || "Vehicle"}`);

                    items.push({
                        description: vehicleDesc,
                        blockType: "VEHICLE",
                        vehicleId: block.vehicleId || null,
                        quantity: parseFloat(qty.toFixed(2)),
                        days: days,
                        unitPrice: parseFloat(unitPrice.toFixed(2)),
                        total: parseFloat(total.toFixed(2)),
                        regularHours: regularHours,
                        overtimeHours: overtimeHours,
                        holidayHours: 0,
                        details: {
                            period: `${effectiveStart.toLocaleDateString()} - ${effectiveEnd.toLocaleDateString()}`
                        }
                    });
                    totalAmount += total;

                    if (block.withOperator) {
                        const opRate = Number(block.hourlyRate || 0);
                        const opRegHours = days * fullDayHours;
                        const opOtHours = days * (block.plannedOvertimeHours || 0);
                        const opQty = opRegHours + opOtHours;
                        const opTotal = opRegHours * opRate + opOtHours * opRate * overtimeMultiplier;
                        const opDesc = cleanDescription(`Operator: ${block.operatorName || "N/A"} (on ${block.regNo || "Vehicle"})`);

                        items.push({
                            description: opDesc,
                            blockType: "OPERATOR",
                            vehicleId: block.vehicleId || null,
                            quantity: parseFloat(opQty.toFixed(2)),
                            days: days,
                            unitPrice: parseFloat(opRate.toFixed(2)),
                            total: parseFloat(opTotal.toFixed(2)),
                            regularHours: opRegHours,
                            overtimeHours: opOtHours,
                            holidayHours: 0,
                            details: {
                                period: `${effectiveStart.toLocaleDateString()} - ${effectiveEnd.toLocaleDateString()}`
                            }
                        });
                        totalAmount += opTotal;
                    }
                } else if (bt === "OPERATOR") {
                    const opRate = Number(block.hourlyRate || 0);
                    const opRegHours = days * fullDayHours;
                    const opOtHours = days * (block.plannedOvertimeHours || 0);
                    const opQty = opRegHours + opOtHours;
                    const opTotal = opRegHours * opRate + opOtHours * opRate * overtimeMultiplier;
                    const opDesc = cleanDescription(`Operator: ${block.operatorName || "N/A"}`);

                    items.push({
                        description: opDesc,
                        blockType: "OPERATOR",
                        quantity: parseFloat(opQty.toFixed(2)),
                        days: days,
                        unitPrice: parseFloat(opRate.toFixed(2)),
                        total: parseFloat(opTotal.toFixed(2)),
                        regularHours: opRegHours,
                        overtimeHours: opOtHours,
                        holidayHours: 0,
                        details: {
                            period: `${effectiveStart.toLocaleDateString()} - ${effectiveEnd.toLocaleDateString()}`
                        }
                    });
                    totalAmount += opTotal;
                } else if (bt === "MATERIAL") {
                    const qty = Number(block.quantity || 1);
                    const unitPrice = Number(block.materialCostPerDay || 0);
                    const total = qty * days * unitPrice;
                    items.push({
                        description: cleanDescription(`Material: ${block.materialName || "N/A"}`),
                        blockType: "MATERIAL",
                        quantity: qty,
                        days: days,
                        unitPrice: parseFloat(unitPrice.toFixed(2)),
                        total: parseFloat(total.toFixed(2)),
                        regularHours: 0,
                        overtimeHours: 0,
                        holidayHours: 0,
                        details: {
                            period: `${effectiveStart.toLocaleDateString()} - ${effectiveEnd.toLocaleDateString()}`
                        }
                    });
                    totalAmount += total;
                } else if (bt === "LABOUR") {
                    const qty = Number(block.quantity || 1);
                    const unitPrice = Number(block.labourCostPerDay || 0);
                    const total = qty * days * unitPrice;
                    items.push({
                        description: cleanDescription(`Labour: ${block.labourTypeName || "N/A"}`),
                        blockType: "LABOUR",
                        quantity: qty,
                        days: days,
                        unitPrice: parseFloat(unitPrice.toFixed(2)),
                        total: parseFloat(total.toFixed(2)),
                        regularHours: 0,
                        overtimeHours: 0,
                        holidayHours: 0,
                        details: {
                            period: `${effectiveStart.toLocaleDateString()} - ${effectiveEnd.toLocaleDateString()}`
                        }
                    });
                    totalAmount += total;
                }
            }
        }

        const enableVat = !!companySettings.enableVat;
        const vatPercentage = enableVat ? (Number(companySettings.vatPercentage) || 0) : 0;
        
        const subtotal = totalAmount;
        const vatAmount = (subtotal * vatPercentage) / 100;
        const grandTotal = subtotal + vatAmount;

        return NextResponse.json({
            items,
            hasDetourBlocks,
            subtotal: parseFloat(subtotal.toFixed(2)),
            vatEnabled: enableVat,
            vatPercentage: vatPercentage,
            vatAmount: parseFloat(vatAmount.toFixed(2)),
            grandTotal: parseFloat(grandTotal.toFixed(2)),
            totalAmount: parseFloat(grandTotal.toFixed(2)),
            lpoNumber: projectLpo.lpoNumber || null,
            lpoAttachmentPath: projectLpo.lpoAttachmentPath || null,
            lpoAttachmentName: projectLpo.lpoAttachmentName || null,
            customer: fetchedCustomer ? {
                id: fetchedCustomer.id,
                companyName: fetchedCustomer.companyName,
                email: fetchedCustomer.email,
                address: fetchedCustomer.address,
                phone: fetchedCustomer.phone,
                phoneCountryCode: fetchedCustomer.phoneCountryCode,
                trn: fetchedCustomer.trn
            } : null
        });
    } catch (error) {
        if (error instanceof z.ZodError) return NextResponse.json({ message: "Validation error", errors: error.errors }, { status: 400 });
        console.error("Invoice preview error:", error);
        return NextResponse.json({ message: "Error calculating invoice" }, { status: 500 });
    }
}

