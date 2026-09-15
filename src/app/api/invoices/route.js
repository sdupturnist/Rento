import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { format } from "date-fns";
import { ensureInvoiceColumns, ensureInvoiceSettingsColumns } from "@/app/lib/invoice-schema";
import { ensureTimesheetLineColumns } from "@/app/lib/timesheet-line-columns";
import { fetchInvoiceItems, computeInvoiceItemTotal } from "@/app/lib/invoice-helpers";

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
    if (!session || !canView) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    try {
        await ensureInvoiceColumns(request);

        const { searchParams } = new URL(request.url);
        const page = parseInt(searchParams.get("page") || "0");
        const perPage = Math.min(Math.max(parseInt(searchParams.get("perPage") || "25") || 25, 1), 100);
        const search = (searchParams.get("search") || "").trim();

        const joins = `
            FROM \`invoices\` i
            LEFT JOIN \`customers\` c ON i.customerId = c.id
            LEFT JOIN \`projects\` p ON i.projectId = p.id
            LEFT JOIN \`timesheets\` t ON i.timesheetId = t.id
        `;
        const selectCols = `i.*,
                   c.companyName as customer_companyName,
                   c.email as customer_email,
                   c.address as customer_address,
                   c.phone as customer_phone,
                   c.phoneCountryCode as customer_phoneCountryCode,
                   c.trn as customer_trn,
                   p.name as project_name,
                   t.timesheetCode as timesheet_timesheetCode`;

        const whereClauses = [];
        const whereParams = [];
        if (search) {
            whereClauses.push("(i.invoiceNumber LIKE ? OR c.companyName LIKE ? OR p.name LIKE ?)");
            const s = `%${search}%`;
            whereParams.push(s, s, s);
        }
        const whereStr = whereClauses.length ? "WHERE " + whereClauses.join(" AND ") : "";

        let total = null;
        let limitStr = "";
        if (page > 0) {
            const [[countRow]] = await dbTenant(`SELECT COUNT(*) as total ${joins} ${whereStr}`, whereParams);
            total = Number(countRow.total);
            const offset = (page - 1) * perPage;
            limitStr = ` LIMIT ${perPage} OFFSET ${offset}`;
        }

        const [invoices] = await dbTenant(
            `SELECT ${selectCols} ${joins} ${whereStr} ORDER BY i.createdAt DESC${limitStr}`,
            whereParams
        );

        // Format for frontend
        const formatted = invoices.map(i => ({
            ...i,
            customer: i.customer_companyName ? {
                companyName: i.customer_companyName,
                email: i.customer_email,
                address: i.customer_address,
                phone: i.customer_phone,
                phoneCountryCode: i.customer_phoneCountryCode,
                trn: i.customer_trn
            } : null,
            project: i.project_name ? { name: i.project_name } : null,
            // i.timesheetId is already the invoice row's own FK column (from i.*) — the join
            // above only adds the human-readable code, so both are available here without an
            // extra column alias.
            timesheet: i.timesheet_timesheetCode ? { id: i.timesheetId, timesheetCode: i.timesheet_timesheetCode } : null,
        }));

        if (page > 0) {
            return NextResponse.json({ data: formatted, total, page, perPage });
        }
        return NextResponse.json(formatted);
    }
    catch (error) {
        console.error("Failed to fetch invoices:", error);
        return NextResponse.json({ error: "Failed to fetch invoices" }, { status: 500 });
    }
}

export async function POST(request) {
    const session = await verifySession();
    const canEdit = session ? await verifySessionPermission(session, "Invoices", "Edit") : false;
    if (!session || !canEdit) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        await ensureInvoiceColumns(request);
        const body = await request.json();
        const {
            timesheetId, date, dueDate, reference, notes, applyVat,
            lpoNumber, lpoAttachmentPath, lpoAttachmentName,
            adjustmentAmount, adjustmentNote,
            attachmentPath, attachmentName, isSignedTimesheet, signatureDate,
            terms, showOperatorInPdf, groupDetourInPdf
        } = body;

        if (!timesheetId) return NextResponse.json({ error: "timesheetId is required" }, { status: 400 });
        if (!date || isNaN(new Date(date).getTime())) return NextResponse.json({ error: "Valid invoice date is required" }, { status: 400 });
        if (dueDate && isNaN(new Date(dueDate).getTime())) return NextResponse.json({ error: "Valid due date is required" }, { status: 400 });

        await ensureInvoiceSettingsColumns();
        const [invSettingsRows] = await dbTenant("SELECT defaultShowOperatorInPdf, defaultGroupDetourInPdf FROM `invoice_settings` LIMIT 1");
        const invSettingsDefaults = invSettingsRows?.[0];
        const resolvedShowOperatorInPdf = showOperatorInPdf !== undefined ? showOperatorInPdf : !!invSettingsDefaults?.defaultShowOperatorInPdf;
        const resolvedGroupDetourInPdf = groupDetourInPdf !== undefined ? groupDetourInPdf : !!invSettingsDefaults?.defaultGroupDetourInPdf;

        // 1. Fetch Timesheet with Relations for Aggregation
        const [timesheetRows] = await dbTenant(`
            SELECT t.*, c.companyName as customer_companyName, p.name as project_name, p.fullDayHours as project_fullDayHours
            FROM \`timesheets\` t
            LEFT JOIN \`customers\` c ON t.customerId = c.id
            LEFT JOIN \`projects\` p ON t.projectId = p.id
            WHERE t.id = ?
        `, [timesheetId]);
        const timesheet = timesheetRows[0];

        if (!timesheet) {
            return NextResponse.json({ error: "Timesheet not found" }, { status: 404 });
        }

        if (timesheet.isInternal) {
            return NextResponse.json({ error: "Internal timesheets cannot be invoiced." }, { status: 400 });
        }

        const [existingInvoiceRows] = await dbTenant("SELECT id FROM `invoices` WHERE timesheetId = ?", [timesheetId]);
        if (existingInvoiceRows.length > 0 || timesheet.status === "INVOICED") {
            return NextResponse.json({ error: "Timesheet is already invoiced" }, { status: 400 });
        }

        if (!timesheet.approvedAt) {
            return NextResponse.json({ error: "Timesheet must be approved to be invoiced" }, { status: 400 });
        }

        // Fetch Company Settings
        const [settingsRows] = await dbTenant("SELECT enableVat, vatPercentage, fullDayHours FROM `company_settings` LIMIT 1");
        const companySettings = settingsRows[0];
        let fullDayHours = Number(companySettings?.fullDayHours || 8);
        if (timesheet.project_fullDayHours !== null && timesheet.project_fullDayHours !== undefined) {
            fullDayHours = Number(timesheet.project_fullDayHours);
        }

        let invoiceItemsData = [];
        let totalInvoiceAmount = 0;
        const overtimeMultiplier = Number(timesheet.overtimeMultiplier || 1.5);
        const holidayMultiplier = Number(timesheet.holidayMultiplier || 2.0);

        if (body.items && Array.isArray(body.items) && body.items.length > 0) {
            for (const item of body.items) {
                const qty = Number(item.quantity || 0);
                const price = Number(item.unitPrice || 0);
                const billedHoursRaw = item.billedHours != null ? Number(item.billedHours) : null;
                const billedHours = (billedHoursRaw != null && Number.isFinite(billedHoursRaw) && billedHoursRaw >= 0)
                    ? billedHoursRaw
                    : null;
                // Recomputed server-side per blockType (BUNDLE=days*price, MATERIAL/LABOUR=
                // qty*days*price, OPERATOR=reg/OT/holiday-weighted, VEHICLE=billedHours*price)
                // — a blind quantity*price here silently dropped the days factor for BUNDLE/
                // MATERIAL/LABOUR and the OT/holiday multipliers for OPERATOR, since only
                // VEHICLE's day-rate-floor case was ever special-cased.
                const total = computeInvoiceItemTotal(
                    { ...item, quantity: qty, unitPrice: price, billedHours },
                    { overtimeMultiplier, holidayMultiplier }
                );
                invoiceItemsData.push({
                    description: item.description,
                    blockType: item.blockType || null,
                    vehicleId: item.vehicleId || null,
                    detourBlockId: item.detourBlockId || null,
                    quantity: qty,
                    unitPrice: price,
                    total: total,
                    regularHours: Number(item.regularHours || 0),
                    overtimeHours: Number(item.overtimeHours || 0),
                    holidayHours: Number(item.holidayHours || 0),
                    billedHours,
                    days: Number(item.days || 0),
                });
                totalInvoiceAmount += total;
            }
        } else {
            await ensureTimesheetLineColumns();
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

            const groups = {};

            for (const line of lines) {
                const bt = line.blockType || "VEHICLE";
                const isBundled = line.detourBlockId && line.bundleBilling;

                // A group's unitPrice/baseRentType are only ever taken from the FIRST line seen
                // for that key (below) — folding rateSnapshot into VEHICLE/OPERATOR keys means a
                // mid-period rate change starts a new group instead of silently averaging a
                // blended `total` (already correct, per-day-summed) against a stale unitPrice.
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
                // real actual-hours sums above. Falls back to this line's actual regularHours
                // for pre-migration legacy rows where billedHours is null/undefined.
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
                    invoiceItemsData.push({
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
                    invoiceItemsData.push({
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
                    // Use g.totalAmount (the sum of each day's own calculatedAmount, already
                    // computed per-day by aggregateLogsIntoLines when the timesheet was
                    // generated/approved) rather than re-deriving it from a whole-group
                    // regularHours floor here — a single Math.max(sum, days*fullDayHours) floor
                    // across the whole period silently drops overage on uneven-hours days (e.g.
                    // a 2h day + a 10h day would floor to 16h total instead of billing a full day
                    // for the 2h day plus a full day + 2h overtime for the 10h day).
                    const total = g.totalAmount;

                    invoiceItemsData.push({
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

                    invoiceItemsData.push({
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
                    invoiceItemsData.push({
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
        }

        // 3. VAT logic
        const useVat = applyVat === undefined ? !!companySettings?.enableVat : Boolean(applyVat && companySettings?.enableVat);
        const vatPercentage = useVat ? (Number(companySettings?.vatPercentage) || 0) : 0;
        const subtotal = totalInvoiceAmount;
        const vatAmount = useVat ? (subtotal * vatPercentage / 100) : 0;
        const grandTotal = subtotal + vatAmount + Number(adjustmentAmount || 0);

        const { withTenantTransaction } = await import("@/app/lib/db");
        const invoiceId = await withTenantTransaction(async (tx) => {
            // Re-check status inside transaction
            const [fresh] = await tx.execute("SELECT status FROM `timesheets` WHERE id = ? FOR UPDATE", [timesheetId]);
            if (!fresh[0] || fresh[0].status === "INVOICED") throw new Error("Timesheet already invoiced");

            const [invSettings] = await tx.execute("SELECT * FROM `invoice_settings` LIMIT 1");
            const { reserveSequentialCode } = await import("@/app/lib/sequential-code");
            const { code: invoiceNumber } = await reserveSequentialCode(tx, {
                tableName: "invoice_settings",
                createSql: "INSERT INTO `invoice_settings` (codePrefix, startingNumber, numberPadding, updatedAt) VALUES (?, ?, ?, NOW())",
                createParams: ["INV", 1, 5],
                prefixField: "codePrefix", numberField: "startingNumber", paddingField: "numberPadding", separator: "-",
                entityTableName: "invoices",
                entityCodeField: "invoiceNumber",
            });

            const [invResult] = await tx.execute(`
                INSERT INTO \`invoices\`
                (invoiceNumber, date, dueDate, reference, notes, customerId, projectId, timesheetId,
                 subtotal, vatEnabled, vatPercentage, vatAmount, grandTotal, totalAmount,
                 periodStart, periodEnd, status,
                 lpoNumber, lpoAttachmentPath, lpoAttachmentName,
                 adjustmentAmount, adjustmentNote,
                 attachmentPath, attachmentName, isSignedTimesheet, signatureDate,
                 terms, showOperatorInPdf, groupDetourInPdf, createdAt, updatedAt)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
            `, [
                invoiceNumber, new Date(date), dueDate ? new Date(dueDate) : null, reference || null, notes || null,
                timesheet.customerId, timesheet.projectId, timesheetId,
                subtotal, useVat ? 1 : 0, vatPercentage, vatAmount, grandTotal, grandTotal,
                timesheet.periodStart, timesheet.periodEnd, "GENERATED",
                lpoNumber !== undefined ? (lpoNumber || null) : (timesheet.lpoNumber || null),
                lpoAttachmentPath !== undefined ? (lpoAttachmentPath || null) : (timesheet.lpoAttachmentPath || null),
                lpoAttachmentName !== undefined ? (lpoAttachmentName || null) : (timesheet.lpoAttachmentName || null),
                Number(adjustmentAmount || 0), adjustmentNote || null,
                attachmentPath !== undefined ? (attachmentPath || null) : (timesheet.attachmentPath || null),
                attachmentName !== undefined ? (attachmentName || null) : (timesheet.attachmentName || null),
                isSignedTimesheet !== undefined ? (isSignedTimesheet ? 1 : 0) : (timesheet.isSignedTimesheet ? 1 : 0),
                signatureDate !== undefined ? (signatureDate ? new Date(signatureDate) : null) : (timesheet.signatureDate || null),
                terms || null, resolvedShowOperatorInPdf ? 1 : 0, resolvedGroupDetourInPdf ? 1 : 0,
            ]);

            const newInvoiceId = invResult.insertId;

            for (const item of invoiceItemsData) {
                await tx.execute(`
                    INSERT INTO \`invoice_items\`
                    (invoiceId, description, quantity, unitPrice, total, regularHours, overtimeHours, holidayHours, billedHours, days, blockType, vehicleId, detourBlockId)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [newInvoiceId, item.description, item.quantity, item.unitPrice, item.total, item.regularHours, item.overtimeHours, item.holidayHours, item.billedHours ?? null, item.days || 0, item.blockType || null, item.vehicleId || null, item.detourBlockId || null]);
            }

            if (invSettings[0]?.lockTimesheetOnCreate !== false) {
                await tx.execute("UPDATE `timesheets` SET status = 'INVOICED', updatedAt = NOW() WHERE id = ?", [timesheetId]);
            }

            return newInvoiceId;
        });

        await logActivity("INVOICE", invoiceId, "CREATE", `Invoice created for timesheet ${timesheet.timesheetCode}`);
        const baseUrl = process.env.APP_BASE_URL || request.nextUrl.origin;
        sendInvoiceNotification(invoiceId, session, baseUrl).catch(err => console.error("Notification failed:", err));

        return NextResponse.json({ success: true, invoiceId });
    }
    catch (error) {
        console.error("Failed to create invoice:", error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}

async function sendInvoiceNotification(invoiceId, actingUser, baseUrl) {
    const [notifRows] = await dbTenant("SELECT * FROM `notification_settings` LIMIT 1");
    const notif = notifRows[0];
    if (!notif?.sendInvoiceToCustomer) return;

    const [invRows] = await dbTenant(`
        SELECT i.*,
               c.email as customerEmail, c.companyName as customerName,
               c.address as customerAddress, c.phone as customerPhone, c.phoneCountryCode as customerPhoneCountryCode,
               c.trn as customerTrn,
               p.name as projectName, t.timesheetCode
        FROM \`invoices\` i
        JOIN \`customers\` c ON i.customerId = c.id
        LEFT JOIN \`projects\` p ON i.projectId = p.id
        LEFT JOIN \`timesheets\` t ON i.timesheetId = t.id
        WHERE i.id = ?
    `, [invoiceId]);
    const invoice = invRows[0];
    if (!invoice?.customerEmail) return;

    const [brandingRows] = await dbTenant("SELECT * FROM `branding_settings` LIMIT 1");
    const appName = brandingRows[0]?.appName || "RentO";
    const appInitials = appName.split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase();
    const [compRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
    const companySettings = compRows[0] || {};

    let attachments = [];
    try {
        const { generateInvoicePDFBuffer } = await import("@/app/lib/pdfGenerator");
        const itemRows = await fetchInvoiceItems(invoiceId);
        const [detourCheck] = await dbTenant("SELECT COUNT(*) as count FROM `timesheet_lines` WHERE timesheetId = ? AND detourBlockId IS NOT NULL", [invoice.timesheetId]);
        const hasDetourBlocks = detourCheck?.[0]?.count > 0;
        
        const fullInvoice = { 
            ...invoice, 
            items: itemRows, 
            hasDetourBlocks,
            customer: { 
                companyName: invoice.customerName,
                email: invoice.customerEmail,
                address: invoice.customerAddress || null,
                phone: invoice.customerPhone || null,
                phoneCountryCode: invoice.customerPhoneCountryCode || "+971",
                trn: invoice.customerTrn || null
            }, 
            project: { name: invoice.projectName } 
        };
        const invoiceBuffer = await generateInvoicePDFBuffer(fullInvoice, compRows[0], brandingRows[0], { showOperator: !!invoice.showOperatorInPdf, groupDetour: !!invoice.groupDetourInPdf });
        attachments.push({ filename: `${invoice.invoiceNumber}.pdf`, content: invoiceBuffer });

        if (notif.attachTimesheetWithInvoice && invoice.timesheetId) {
            const { generateTimesheetPDFBuffer } = await import("@/app/lib/timesheet-pdf");
            const [tsRows] = await dbTenant(`
                SELECT t.*, c.companyName as customer_companyName, p.name as project_name
                FROM \`timesheets\` t
                LEFT JOIN \`customers\` c ON t.customerId = c.id
                LEFT JOIN \`projects\` p ON t.projectId = p.id
                WHERE t.id = ?
            `, [invoice.timesheetId]);
            const [lineRows] = await dbTenant(`
                SELECT l.*, v.vehicleCode, m.name as modelName, o.name as operatorName,
                       mat.name as materialName, lab.labourType as labourTypeName
                FROM \`timesheet_lines\` l
                LEFT JOIN \`vehicles\` v ON l.vehicleId = v.id
                LEFT JOIN \`vehicle_models\` m ON v.modelId = m.id
                LEFT JOIN \`operators\` o ON l.operatorId = o.id
                LEFT JOIN \`materials\` mat ON mat.id = l.materialId
                LEFT JOIN \`labours\` lab ON lab.id = l.labourTypeId
                WHERE l.timesheetId = ?
            `, [invoice.timesheetId]);

            // A VEHICLE line and its paired OPERATOR line (same date + vehicleId) represent
            // the same physical hours worked that day — count it once via the OPERATOR line
            // and skip the paired VEHICLE line to avoid double counting.
            const pairedVehicleDays = new Set(
                lineRows
                    .filter((l) => l.blockType === "OPERATOR" && l.vehicleId)
                    .map((l) => `${new Date(l.date).getTime()}-${l.vehicleId}`)
            );
            const tsBuffer = await generateTimesheetPDFBuffer({
                ...tsRows[0],
                customer: { companyName: tsRows[0].customer_companyName },
                project: { name: tsRows[0].project_name },
                lines: lineRows.map(l => ({
                    ...l,
                    vehicle: l.vehicleId ? { vehicleCode: l.vehicleCode, model: { name: l.modelName } } : null,
                    operator: l.operatorId ? { name: l.operatorName } : null,
                    material: l.materialId ? { name: l.materialName } : null,
                    labour: l.labourTypeId ? { labourType: l.labourTypeName } : null,
                })),
                totalHours: lineRows.reduce((s, l) => {
                    if (l.blockType === "VEHICLE" && pairedVehicleDays.has(`${new Date(l.date).getTime()}-${l.vehicleId}`)) return s;
                    return s + Number(l.totalHours || 0);
                }, 0),
                totalVehicles: new Set(lineRows.filter(l => l.vehicleId).map(l => l.vehicleId)).size,
                totalOperators: new Set(lineRows.filter(l => l.operatorId).map(l => l.operatorId)).size,
                companySettings: compRows[0],
                branding: brandingRows[0]
            });
            attachments.push({ filename: `${invoice.timesheetCode}.pdf`, content: tsBuffer });
        }
    } catch (e) {
        console.error("PDF attachment failed:", e);
    }

    const [senderRows] = await dbTenant("SELECT name, phone FROM `users` WHERE id = ? LIMIT 1", [actingUser?.userId]);
    const sender = senderRows?.[0] || {};
    const logoUrl = companySettings.pdfLogoUrl || brandingRows[0]?.logoUrl || "";
    const absoluteLogoUrl = logoUrl && !/^https?:\/\//i.test(logoUrl) ? `${baseUrl}${logoUrl}` : logoUrl;
    const logoHtml = absoluteLogoUrl
        ? `<img src="${absoluteLogoUrl}" alt="${appName}" style="height:42px; width:auto; object-fit:contain;" />`
        : `<div style="display:flex; align-items:center; gap:10px;"><div style="width:42px; height:42px; border-radius:12px; background:#4f46e5; display:flex; align-items:center; justify-content:center; color:#fff; font-weight:700; font-size:16px;">${appInitials}</div><div style="font-size:18px; font-weight:700; color:#0f172a;">${appName}</div></div>`;

    const { sendMail } = await import("@/app/lib/email");
    await sendMail({
        to: invoice.customerEmail,
        subject: `${appName}: Invoice ${invoice.invoiceNumber}`,
        template: "invoice.html",
        variables: {
            LOGO_HTML: logoHtml,
            CUSTOMER_NAME: invoice.customerName || "Customer",
            SENDER_NAME: sender.name || "",
            COMPANY_NAME: companySettings.companyName || appName,
            SENDER_PHONE: sender.phone || "",
        },
        attachments: attachments.length > 0 ? attachments : undefined,
        fromEmail: actingUser?.email,
        fromName: sender.name || undefined,
    });
}

