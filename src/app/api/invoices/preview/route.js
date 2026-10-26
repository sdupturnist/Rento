import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { z } from "zod";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { differenceInDays, max, min } from "date-fns";
import { ensureTimesheetLineColumns } from "@/app/lib/timesheet-line-columns";
import { getLabourSettingsStrict } from "@/app/lib/labour-mode";
import { estimatePersonLabourHours } from "@/app/lib/labour-preview";
import { resolveDayHourLimits } from "@/app/lib/hour-split";
import { monthlyDivisor } from "@/app/lib/rent-type-snapshot";
import { zodErrorBody } from "@/app/lib/zod-response";
import { findZeroBillingLines, timesheetMultipliersDiffer, timesheetBillingBasisDiffers, resolveBillingFullDayHours, resolveBillingMonthlyBasis } from "@/app/lib/invoice-totals";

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
        // Accepts either `timesheetIds` (comma-separated, multi-timesheet invoice) or the
        // legacy singular `timesheetId` — both funnel into the same `ids` array below.
        const timesheetIdsParam = searchParams.get("timesheetIds");
        const timesheetIdParam = searchParams.get("timesheetId");
        const ids = timesheetIdsParam
            ? [...new Set(timesheetIdsParam.split(",").map((s) => Number(s.trim())).filter((n) => !Number.isNaN(n)))]
            : (timesheetIdParam ? [Number(timesheetIdParam)] : []);
        if (ids.length === 0) {
            return NextResponse.json({ error: "At least one timesheetId is required" }, { status: 400 });
        }

        await ensureTimesheetLineColumns();

        // Fetch every selected timesheet
        const placeholders = ids.map(() => "?").join(",");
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
            WHERE t.id IN (${placeholders})
        `, ids);

        if (timesheetRows.length !== ids.length) {
            return NextResponse.json({ error: "One or more timesheets were not found" }, { status: 404 });
        }
        const byId = new Map(timesheetRows.map((t) => [t.id, t]));
        const timesheets = ids.map((id) => byId.get(id));
        const timesheet = timesheets[0]; // primary — LPO/multiplier settings carry over from this one

        // Fetch Company Settings
        const [settingsRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
        const companySettings = settingsRows[0];
        // Billing basis frozen on the timesheet at generation; legacy timesheets use the live values.
        const fullDayHours = resolveBillingFullDayHours(timesheet, companySettings?.fullDayHours);
        const monthlyRateBasis = resolveBillingMonthlyBasis(timesheet, companySettings?.monthlyRateBasis);
        const overtimeMultiplier = Number(timesheet.overtimeMultiplier || 1.5);
        const holidayMultiplier = Number(timesheet.holidayMultiplier || 2.0);

        const { fetchAndAggregateTimesheetLines } = await import("@/app/lib/invoice-helpers");
        const { invoiceItemsData: items, totalInvoiceAmount } = await fetchAndAggregateTimesheetLines(ids, { fullDayHours, overtimeMultiplier, holidayMultiplier, monthlyRateBasis });

        const useVat = !!companySettings?.enableVat;
        const vatPercentage = useVat ? (Number(companySettings?.vatPercentage) || 0) : 0;
        const subtotal = totalInvoiceAmount;
        const vatAmount = useVat ? (subtotal * vatPercentage / 100) : 0;
        const grandTotal = subtotal + vatAmount;

        const lpoNumber = timesheet.lpoNumber || timesheet.project_lpoNumber || null;
        const lpoAttachmentPath = timesheet.lpoAttachmentPath || timesheet.project_lpoAttachmentPath || null;
        const lpoAttachmentName = timesheet.lpoAttachmentName || timesheet.project_lpoAttachmentName || null;

        // Visible, non-blocking warnings: lines that bill 0 (zero/missing rate), and a multi-timesheet
        // selection whose multipliers differ (creating that invoice is rejected by POST).
        const warnings = findZeroBillingLines(items);
        if (timesheetMultipliersDiffer(timesheets)) {
            warnings.push("The selected timesheets use different overtime/holiday multipliers and cannot be combined into one invoice.");
        }

        if (timesheetBillingBasisDiffers(timesheets)) {
            warnings.push("The selected timesheets were generated with different full-day hours or monthly-rate basis and cannot be combined into one invoice.");
        }

        return NextResponse.json({
            items,
            warnings,
            overtimeMultiplier,
            holidayMultiplier,
            subtotal: parseFloat(subtotal.toFixed(4)),
            vatEnabled: useVat,
            vatPercentage: vatPercentage,
            vatAmount: parseFloat(vatAmount.toFixed(4)),
            grandTotal: parseFloat(grandTotal.toFixed(4)),
            totalAmount: parseFloat(grandTotal.toFixed(4)),
            lpoNumber,
            lpoAttachmentPath,
            lpoAttachmentName,
            // Every selected timesheet's own code+period, for InvoiceForm.jsx to show and for
            // the PDF to list — plus the combined period across all of them.
            timesheets: timesheets.map((t) => ({ id: t.id, timesheetCode: t.timesheetCode, periodStart: t.periodStart, periodEnd: t.periodEnd })),
            periodStart: timesheets.reduce((min, t) => (new Date(t.periodStart) < new Date(min) ? t.periodStart : min), timesheet.periodStart),
            periodEnd: timesheets.reduce((max, t) => (new Date(t.periodEnd) > new Date(max) ? t.periodEnd : max), timesheet.periodEnd),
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
            SELECT a.*, p.name as projectName, p.fullDayHours as project_fullDayHours,
                   p.overtimeStartsAfter as project_overtimeStartsAfter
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
        const { labourOtEnabled } = await getLabourSettingsStrict();
        const holidayMultiplier = Number(companySettings.holidayMultiplier || 2.0);
        const weekendTreatedAs = companySettings.weekendTreatedAs || "OVERTIME";
        const weekendDays = Array.isArray(companySettings.weekendDays) ? companySettings.weekendDays : [];
        const [assignSettingsRows] = await dbTenant("SELECT includeWeekendsForAutoLogs FROM `assignment_settings` LIMIT 1");
        const globalIncludeWeekends = !!assignSettingsRows?.[0]?.includeWeekendsForAutoLogs;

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
                       lab.labourType as labourTypeName, lab.costPerDay as labourCostPerDay, lab.hourlyRate as labourHourlyRate, lab.labourMode as labourMode,
                       dt.name as detourTemplateName, dt.bundleCostPerDay, b.bundlePrice,
                       pb.bundleBilling as parentBundleBilling,
                       pb.includeWeekendsForAutoLogs as parentIncludeWeekends, pb.plannedOvertimeHours as parentPlannedOvertimeHours,
                       pb.isTimedShift as parentIsTimedShift, pb.shiftDurationHours as parentShiftDurationHours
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
                                   : (block.baseRentType === "MONTHLY" ? rentAmount / monthlyDivisor(companySettings.monthlyRateBasis, effectiveStart) / fullDayHours : rentAmount); // projection: live basis, month of the block start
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
                } else if (bt === "LABOUR" && block.labourMode === "PERSON") {
                    // Person labour = operator maths over the actual days (weekend rules, shift pattern,
                    // planned OT only while the OT switch is on), mirroring the time-log generator.
                    // Decided from the labour row's own mode. A detour child shares its parent
                    // block's pattern, like the generator.
                    const lRate = Number(block.labourHourlyRate || 0);
                    const pattern = block.detourBlockId && block.parentIncludeWeekends !== undefined && block.parentIncludeWeekends !== null
                        ? { includeWeekends: block.parentIncludeWeekends, plannedOvertimeHours: block.parentPlannedOvertimeHours, isTimedShift: block.parentIsTimedShift, shiftDurationHours: block.parentShiftDurationHours }
                        : { includeWeekends: block.includeWeekendsForAutoLogs, plannedOvertimeHours: block.plannedOvertimeHours, isTimedShift: block.isTimedShift, shiftDurationHours: block.shiftDurationHours };
                    const { otLimit } = resolveDayHourLimits({
                        projectFullDayHours: assignment.project_fullDayHours,
                        projectOvertimeStartsAfter: assignment.project_overtimeStartsAfter,
                        globalFullDayHours: companyFullDayHours,
                        globalOvertimeStartsAfter: companySettings.overtimeStartsAfter ?? companyFullDayHours,
                    });
                    const est = estimatePersonLabourHours({
                        startDate: effectiveStart, endDate: effectiveEnd, fullDayHours, otLimit,
                        plannedOvertimeHours: pattern.plannedOvertimeHours,
                        isTimedShift: !!pattern.isTimedShift, shiftDurationHours: pattern.shiftDurationHours,
                        includeWeekends: pattern.includeWeekends ?? globalIncludeWeekends,
                        weekendDays, weekendTreatedAs, labourOtEnabled,
                    });
                    const lReg = est.regularHours, lOt = est.overtimeHours, lHol = est.holidayHours;
                    const lTotal = lReg * lRate + lOt * lRate * overtimeMultiplier + lHol * lRate * holidayMultiplier;
                    items.push({
                        description: cleanDescription(`Labour: ${block.labourTypeName || "N/A"}`),
                        blockType: "LABOUR",
                        labourMode: "PERSON",
                        quantity: parseFloat((lReg + lOt + lHol).toFixed(2)),
                        days: est.billedDays,
                        unitPrice: parseFloat(lRate.toFixed(2)),
                        total: parseFloat(lTotal.toFixed(2)),
                        regularHours: lReg,
                        overtimeHours: lOt,
                        holidayHours: lHol,
                        details: {
                            period: `${effectiveStart.toLocaleDateString()} - ${effectiveEnd.toLocaleDateString()}`
                        }
                    });
                    totalAmount += lTotal;
                } else if (bt === "LABOUR") {
                    const qty = Number(block.quantity || 1);
                    const unitPrice = Number(block.labourCostPerDay || 0);
                    const total = qty * days * unitPrice;
                    items.push({
                        description: cleanDescription(`Labour: ${block.labourTypeName || "N/A"}`),
                        blockType: "LABOUR",
                        labourMode: "QUANTITY",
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
        if (error instanceof z.ZodError) return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        console.error("Invoice preview error:", error);
        return NextResponse.json({ message: "Error calculating invoice" }, { status: 500 });
    }
}

