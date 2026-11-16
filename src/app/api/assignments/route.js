import { resolveBlockQuantity } from "@/app/lib/labour-mode";
import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { resolveBundlePrice } from "@/app/lib/bundle-price";
import { z } from "zod";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { AppError } from "@/app/lib/errors";
import { assertPlannedOvertimeFits } from "@/app/lib/booking-guards";
import {
    checkVehicleAvailability,
    checkOperatorAvailability,
    checkMaterialAvailability,
    checkLabourAvailability,
    isOperatorLive,
    normalizeOperatorId,
} from "@/app/lib/availability";
import { isValidShiftDuration, isValidShiftTimeString } from "@/app/lib/shift-utils";
import { ensureAssignmentBlockShiftColumns } from "@/app/lib/assignment-block-columns";
import { isSafeUploadUrl } from "@/app/lib/file-storage";
import { zodErrorBody } from "@/app/lib/zod-response";
import { endsBeforeStartDay } from "@/app/lib/field-limits";
import { parsePaging } from "@/app/lib/paging";
import { escapeLike } from "@/app/lib/sql-like";
import { ensureAssignmentQuoteColumn, assignmentQuoteError, normalizeQuoteId } from "@/app/lib/assignment-quote";

const attachmentSchema = z.object({
    name: z.string().min(1),
    // Must be a same-origin /api/uploads/... path from our own upload endpoint — an unrestricted
    // string here is a stored-XSS vector (e.g. a javascript: URL) once rendered in a plain <a href>.
    url: z.string().min(1).refine(isSafeUploadUrl, "Invalid attachment URL"),
    remarks: z.string().optional().nullable(),
});

// Child block for DETOUR — same resource types without further nesting
const detourChildSchema = z.object({
    blockType: z.enum(["VEHICLE", "OPERATOR", "MATERIAL", "LABOUR"]),
    vehicleId: z.coerce.number().nullable().optional(),
    operatorId: z.coerce.number().nullable().optional(),
    withOperator: z.coerce.boolean().default(false),
    workType: z.string().nullable().optional(),
    materialId: z.coerce.number().nullable().optional(),
    labourTypeId: z.coerce.number().nullable().optional(),
    quantity: z.coerce.number().nullable().optional(),
    billingCycle: z.enum(["HOURLY", "DAILY"]).nullable().optional(),
    enableAutoTimeLogs: z.coerce.boolean().default(true),
    plannedOvertimeHours: z.coerce.number().default(0),
    includeWeekendsForAutoLogs: z.coerce.boolean().default(false),
    attachments: z.array(attachmentSchema).nullable().optional(),
});

const blockSchema = z.object({
    blockType: z.enum(["VEHICLE", "OPERATOR", "MATERIAL", "LABOUR", "DETOUR"]).default("VEHICLE"),
    // VEHICLE / OPERATOR fields
    vehicleId: z.coerce.number().nullable().optional(),
    operatorId: z.coerce.number().nullable().optional(),
    withOperator: z.coerce.boolean().default(false),
    workType: z.string().nullable().optional(),
    // MATERIAL / LABOUR fields
    materialId: z.coerce.number().nullable().optional(),
    labourTypeId: z.coerce.number().nullable().optional(),
    quantity: z.coerce.number().nullable().optional(),
    // DETOUR fields
    detourTemplateId: z.coerce.number().nullable().optional(),
    defaultHours: z.coerce.number().nullable().optional(),
    bundleBilling: z.coerce.boolean().default(false),
    bundlePrice: z.coerce.number().nullable().optional(),
    detourChildren: z.array(detourChildSchema).optional(),
    // Common
    startDate: z.coerce.date(),
    endDate: z.coerce.date(),
    billingCycle: z.enum(["HOURLY", "DAILY"]).nullable().optional(),
    enableAutoTimeLogs: z.coerce.boolean().default(true),
    plannedOvertimeHours: z.coerce.number().default(0),
    includeWeekendsForAutoLogs: z.coerce.boolean().default(false),
    attachments: z.array(attachmentSchema).nullable().optional(),
    isTimedShift: z.coerce.boolean().default(false),
    shiftStartTime: z.string().nullable().optional(),
    shiftDurationHours: z.coerce.number().nullable().optional(),
}).refine(b => !b.isTimedShift || isValidShiftTimeString(b.shiftStartTime), {
    message: "A valid shift start time is required for a timed shift.",
    path: ["shiftStartTime"],
}).refine(b => !b.isTimedShift || isValidShiftDuration(b.shiftDurationHours), {
    message: "Shift duration must be greater than 0 and at most 24 hours.",
    path: ["shiftDurationHours"],
}).refine(b => !endsBeforeStartDay(b.startDate, b.endDate), {
    message: "Block end date cannot be before its start date",
    path: ["endDate"],
});

const createAssignmentSchema = z.object({
    customerId: z.coerce.number().nullable().optional(),
    projectId: z.coerce.number().nullable().optional(),
    // Optional quotation this assignment was booked from (validated against customer/project below).
    quoteId: z.coerce.number().nullable().optional(),
    isInternal: z.coerce.boolean().default(false),
    startDate: z.coerce.date(),
    endDate: z.coerce.date(),
    billingCycle: z.enum(["HOURLY", "DAILY"]).default("DAILY"),
    status: z.enum(["DRAFT", "ACTIVE", "COMPLETED"]).default("ACTIVE"),
    enableAutoTimeLogs: z.coerce.boolean().default(true),
    blocks: z.array(blockSchema).min(1, "At least one block is required"),
    attachments: z.array(attachmentSchema).nullable().optional(),
}).refine(d => d.isInternal || (d.customerId != null && d.customerId > 0), {
    message: "Customer is required for non-internal assignments",
    path: ["customerId"],
}).refine(d => d.isInternal || (d.projectId != null && d.projectId > 0), {
    message: "Project is required for non-internal assignments",
    path: ["projectId"],
}).refine(d => !endsBeforeStartDay(d.startDate, d.endDate), {
    message: "End date cannot be before start date",
    path: ["endDate"],
});

export async function GET(request) {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await verifySessionPermission(session, "Assignment", "List View");
    if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const { page, perPage } = parsePaging(searchParams, { defaultPerPage: 10 });
    const status = searchParams.get("status");
    const search = searchParams.get("search");
    const customerId = searchParams.get("customerId");
    const projectId = searchParams.get("projectId");
    const isInternal = searchParams.get("isInternal");
    const hasDTL = searchParams.get("hasDTL");
    const hideFullyBilled = searchParams.get("hideFullyBilled") === "true";

    let whereClause = "WHERE 1=1";
    const params = [];

    if (status) {
        whereClause += " AND a.status = ?";
        params.push(status);
    }
    if (customerId && !isNaN(parseInt(customerId))) {
        whereClause += " AND a.customerId = ?";
        params.push(parseInt(customerId));
    }
    if (projectId && !isNaN(parseInt(projectId))) {
        whereClause += " AND a.projectId = ?";
        params.push(parseInt(projectId));
    }
    if (isInternal !== null && isInternal !== undefined && isInternal !== "") {
        whereClause += " AND a.isInternal = ?";
        params.push(isInternal === "true" ? 1 : 0);
    }
    if (hasDTL === "true") {
        whereClause += " AND EXISTS (SELECT 1 FROM `daily_time_logs` dtl WHERE dtl.assignmentId = a.id)";
    }
    if (hideFullyBilled) {
        // "Fully billed" = has billable logs and every billable log date sits inside a timesheet period
        // linked to this assignment. Applied in SQL (before LIMIT/COUNT) so pages and totals stay correct.
        whereClause += ` AND NOT (
            EXISTS (SELECT 1 FROM \`daily_time_logs\` bd WHERE bd.assignmentId = a.id AND bd.isBillable = 1)
            AND NOT EXISTS (
                SELECT 1 FROM \`daily_time_logs\` bd WHERE bd.assignmentId = a.id AND bd.isBillable = 1
                AND NOT EXISTS (
                    SELECT 1 FROM \`timesheet_assignments\` bta
                    JOIN \`timesheets\` bt ON bt.id = bta.timesheetId
                    WHERE bta.assignmentId = a.id AND bd.date >= bt.periodStart AND bd.date <= bt.periodEnd
                )
            )
        )`;
    }
    if (search) {
        whereClause += " AND (a.assignmentCode LIKE ? OR c.companyName LIKE ? OR p.name LIKE ?)";
        const s = `%${escapeLike(search)}%`;
        params.push(s, s, s);
    }

    try {
        const offset = (page - 1) * perPage;
        const [assignments] = await dbTenant(`
            SELECT a.*, c.companyName AS customer_companyName, p.name AS project_name
            FROM \`assignments\` a
            LEFT JOIN \`customers\` c ON a.customerId = c.id
            LEFT JOIN \`projects\` p ON a.projectId = p.id
            ${whereClause}
            ORDER BY a.createdAt DESC, a.id DESC
            LIMIT ${perPage} OFFSET ${offset}
        `, params);

        const [countResult] = await dbTenant(`
            SELECT COUNT(*) AS total
            FROM \`assignments\` a
            LEFT JOIN \`customers\` c ON a.customerId = c.id
            LEFT JOIN \`projects\` p ON a.projectId = p.id
            ${whereClause}
        `, params);

        const assignmentIds = (assignments || []).map((a) => a.id);
        const blocksByAssignment = {};
        if (assignmentIds.length > 0) {
            const placeholders = assignmentIds.map(() => "?").join(",");
            const [allBlocks] = await dbTenant(`
                SELECT b.*, v.vehicleCode, v.regNo, o.name AS operatorName,
                       m.name AS materialName, l.labourType, l.labourMode, dt.name AS detourTemplateName
                FROM \`assignment_blocks\` b
                LEFT JOIN \`vehicles\` v ON b.vehicleId = v.id
                LEFT JOIN \`operators\` o ON b.operatorId = o.id
                LEFT JOIN \`materials\` m ON b.materialId = m.id
                LEFT JOIN \`labours\` l ON b.labourTypeId = l.id
                LEFT JOIN \`detour_service_templates\` dt ON b.detourTemplateId = dt.id
                WHERE b.assignmentId IN (${placeholders}) AND (b.detourBlockId IS NULL)
            `, assignmentIds);
            for (const block of allBlocks) {
                if (!blocksByAssignment[block.assignmentId]) blocksByAssignment[block.assignmentId] = [];
                blocksByAssignment[block.assignmentId].push(block);
            }
        }

        // Vehicle count includes vehicles deployed inside DETOUR blocks too, so it's computed
        // from all blocks (not just the top-level ones loaded above for the block list).
        const vehicleIdsByAssignment = {};
        if (assignmentIds.length > 0) {
            const vPlaceholders = assignmentIds.map(() => "?").join(",");
            const [vehicleBlockRows] = await dbTenant(
                `SELECT assignmentId, vehicleId FROM \`assignment_blocks\` WHERE assignmentId IN (${vPlaceholders}) AND blockType = 'VEHICLE' AND vehicleId IS NOT NULL`,
                assignmentIds
            );
            for (const row of vehicleBlockRows || []) {
                (vehicleIdsByAssignment[row.assignmentId] ||= new Set()).add(row.vehicleId);
            }
        }

        const enriched = (assignments || []).map((a) => ({
            ...a,
            customer: a.customerId ? { companyName: a.customer_companyName } : null,
            project: a.projectId ? { name: a.project_name } : null,
            blocks: (blocksByAssignment[a.id] || []).map(enrichBlock),
            totalVehicles: vehicleIdsByAssignment[a.id]?.size ?? 0,
        }));

        // Compute per-assignment DTL-vs-timesheet coverage — powers the "timesheet coverage" ring
        // shown per assignment, and (opt-in) lets us hide (in SQL, see hideFullyBilled above) assignments whose entire billable DTL
        // history is already covered by some existing timesheet(s), i.e. nothing left to bill.
        // Deliberately period-independent (compares against all DTL dates and all timesheet coverage
        // for the assignment) so it works the moment the assignment list loads, without requiring a
        // period to be selected first.
        if (assignmentIds.length > 0) {
            const excludePlaceholders = assignmentIds.map(() => "?").join(",");

            const [dtlDateRows] = await dbTenant(`
                SELECT DISTINCT assignmentId, date FROM \`daily_time_logs\`
                WHERE assignmentId IN (${excludePlaceholders}) AND isBillable = 1
            `, assignmentIds);

            const [coverageRows] = await dbTenant(`
                SELECT ta.assignmentId, t.periodStart, t.periodEnd
                FROM \`timesheet_assignments\` ta
                JOIN \`timesheets\` t ON t.id = ta.timesheetId
                WHERE ta.assignmentId IN (${excludePlaceholders})
            `, assignmentIds);

            const dtlDatesByAssignment = {};
            for (const row of dtlDateRows || []) {
                (dtlDatesByAssignment[row.assignmentId] ||= []).push(row.date);
            }
            const coverageByAssignment = {};
            for (const row of coverageRows || []) {
                (coverageByAssignment[row.assignmentId] ||= []).push([
                    new Date(row.periodStart).getTime(),
                    new Date(row.periodEnd).getTime(),
                ]);
            }

            const coveredDaysFor = (id) => {
                const dates = dtlDatesByAssignment[id] || [];
                const ranges = coverageByAssignment[id] || [];
                if (dates.length === 0 || ranges.length === 0) return 0;
                return dates.filter((d) => {
                    const t = new Date(d).getTime();
                    return ranges.some(([s, e]) => t >= s && t <= e);
                }).length;
            };

            for (const a of enriched) {
                const totalDays = (dtlDatesByAssignment[a.id] || []).length;
                a.timesheetCoverage = { coveredDays: coveredDaysFor(a.id), totalDays };
            }
        }

        return NextResponse.json({
            assignments: enriched,
            total: countResult[0].total,
            page,
            perPage,
        });
    } catch (error) {
        console.error("GET assignments error:", error);
        return NextResponse.json({ message: "Error fetching assignments" }, { status: 500 });
    }
}

function enrichBlock(b) {
    return {
        ...b,
        vehicle: b.vehicleId ? { id: b.vehicleId, vehicleCode: b.vehicleCode, regNo: b.regNo } : null,
        operator: isOperatorLive(b) ? { id: b.operatorId, name: b.operatorName } : null,
        material: b.materialId ? { id: b.materialId, name: b.materialName } : null,
        labour: b.labourTypeId ? { id: b.labourTypeId, labourType: b.labourType, labourMode: b.labourMode } : null,
        detourTemplate: b.detourTemplateId ? { id: b.detourTemplateId, name: b.detourTemplateName } : null,
    };
}

export async function POST(request) {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    // Creating needs "Add" (what the New page gates on) or "Edit" (the original requirement, kept).
    const canEdit = ((await verifySessionPermission(session, "Assignment", "Add")) || (await verifySessionPermission(session, "Assignment", "Edit")));
    if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    try {


        await ensureAssignmentBlockShiftColumns();
        await ensureAssignmentQuoteColumn();

        const body = await request.json();
        const parsed = createAssignmentSchema.parse(body);
        parsed.quoteId = parsed.isInternal ? null : normalizeQuoteId(parsed.quoteId);
        const quoteErr = await assignmentQuoteError({ quoteId: parsed.quoteId, customerId: parsed.customerId, projectId: parsed.projectId, isInternal: parsed.isInternal });
        if (quoteErr) return NextResponse.json({ message: quoteErr }, { status: 400 });

        await assertPlannedOvertimeFits(parsed.blocks, parsed.projectId);

        // Maintenance check for VEHICLE blocks
        const vehicleIds = parsed.blocks
            .filter(b => b.blockType === "VEHICLE" && b.vehicleId)
            .map(b => b.vehicleId);
        if (vehicleIds.length > 0) {
            const placeholders = vehicleIds.map(() => "?").join(",");
            const [mRows] = await dbTenant(
                `SELECT vehicleCode FROM \`vehicles\` WHERE id IN (${placeholders}) AND status = 'UNDER_MAINTENANCE'`,
                vehicleIds
            );
            if (mRows.length > 0) {
                return NextResponse.json(
                    { message: `Vehicles under maintenance: ${mRows.map(r => r.vehicleCode).join(", ")}` },
                    { status: 400 }
                );
            }
        }

        // Validate all block dates fall within assignment date range
        for (const block of parsed.blocks) {
            if (block.startDate < parsed.startDate || block.endDate > parsed.endDate) {
                return NextResponse.json(
                    { message: "Block dates must fall within the assignment date range." },
                    { status: 400 }
                );
            }
        }

        const { validateAssignmentBlocks, lockAssignmentResources } = await import("@/app/lib/availability");

        const assignmentId = await withTenantTransaction(async (tx) => {
            // Lock resource rows first, then validate availability — both must run
            // inside this transaction so concurrent bookings can't double-allocate
            // the same vehicle/operator/material/labour on the same date (TOCTOU).
            await lockAssignmentResources(tx, parsed.blocks);

            // Double-click / double-submit guard (the first request's commit is visible here
            // because the resource row locks above serialise same-resource creates), and the
            // same "expired registration" rule the vehicle pickers already apply in the UI.
            const { assertNoRecentDuplicateAssignment, assertVehiclesRegistrationValid } = await import("@/app/lib/duplicate-guards");
            await assertNoRecentDuplicateAssignment(tx, parsed);
            await assertVehiclesRegistrationValid(tx, parsed.blocks.flatMap(b =>
                b.blockType === "DETOUR"
                    ? (b.detourChildren || []).map(c => c.vehicleId)
                    : [b.vehicleId]
            ));

            await validateAssignmentBlocks(parsed.blocks, null, tx);

            const { code } = await reserveSequentialCode(tx, {
                tableName: "assignment_settings",
                createSql: "INSERT INTO `assignment_settings` (codePrefix, codeStartingNumber, codePadding, updatedAt) VALUES (?, ?, ?, NOW())",
                createParams: ["ASG", 1001, 4],
                prefixField: "codePrefix",
                numberField: "codeStartingNumber",
                paddingField: "codePadding",
                separator: "-",
                entityTableName: "assignments",
                entityCodeField: "assignmentCode",
            });

            const [asgResult] = await tx.execute(`
                INSERT INTO \`assignments\`
                (assignmentCode, customerId, projectId, quoteId, isInternal, startDate, endDate, billingCycle, status, enableAutoTimeLogs, createdAt, updatedAt)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
            `, [
                code,
                parsed.customerId ?? null,
                parsed.projectId ?? null,
                parsed.quoteId ?? null,
                parsed.isInternal ? 1 : 0,
                parsed.startDate,
                parsed.endDate,
                parsed.billingCycle,
                parsed.status,
                parsed.enableAutoTimeLogs ? 1 : 0,
            ]);

            const newId = asgResult.insertId;

            for (const block of parsed.blocks) {
                if (block.blockType === "DETOUR") {
                    // Freeze the template's bundle price on the block so later template edits can't re-price it.
                    const bundlePrice = await resolveBundlePrice(tx, block);
                    // Insert DETOUR parent block
                    const [detourResult] = await tx.execute(`
                        INSERT INTO \`assignment_blocks\`
                        (assignmentId, blockType, detourTemplateId, withOperator, startDate, endDate, defaultHours,
                         plannedOvertimeHours, bundleBilling, bundlePrice, billingCycle, enableAutoTimeLogs,
                         includeWeekendsForAutoLogs, isTimedShift, shiftStartTime, shiftDurationHours,
                         status, createdAt, updatedAt)
                        VALUES (?, 'DETOUR', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', NOW(), NOW())
                    `, [
                        newId,
                        block.detourTemplateId ?? null,
                        block.withOperator ? 1 : 0,
                        block.startDate,
                        block.endDate,
                        block.defaultHours ?? 8,
                        block.plannedOvertimeHours ?? 0,
                        block.bundleBilling ? 1 : 0,
                        bundlePrice,
                        block.billingCycle ?? null,
                        block.enableAutoTimeLogs ? 1 : 0,
                        block.includeWeekendsForAutoLogs ? 1 : 0,
                        block.isTimedShift ? 1 : 0,
                        block.shiftStartTime ?? null,
                        block.shiftDurationHours ?? null,
                    ]);
                    const detourBlockId = detourResult.insertId;

                    // Insert child blocks
                    for (const child of block.detourChildren || []) {
                        await insertBlock(tx, newId, child, block.startDate, block.endDate, detourBlockId);
                    }
                } else {
                    await insertBlock(tx, newId, block, null, null, null);
                }
            }

            if (parsed.attachments?.length > 0) {
                for (const att of parsed.attachments) {
                    await tx.execute(
                        "INSERT INTO `assignment_attachments` (assignmentId, name, url, remarks, createdAt) VALUES (?, ?, ?, ?, NOW())",
                        [newId, att.name, att.url, att.remarks ?? null]
                    );
                }
            }

            return newId;
        });

        await logActivity("ASSIGNMENT", assignmentId, "CREATE", `Assignment created ID: ${assignmentId}`);

        if (parsed.status === "ACTIVE") {
            try {
                const { generateDailyTimeLogs } = await import("@/app/services/timeLogGenerator");
                await generateDailyTimeLogs(new Date());
            } catch (e) { console.error("Auto log trigger failed:", e); }
        }

        return NextResponse.json({ id: assignmentId, success: true }, { status: 201 });
    } catch (error) {
        if (error instanceof z.ZodError) {
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        }
        if (error instanceof AppError) {
            return NextResponse.json({ message: error.message }, { status: error.status });
        }
        console.error("POST assignment error:", error);
        return NextResponse.json({ message: "Error creating assignment" }, { status: 500 });
    }
}

async function insertBlock(tx, assignmentId, block, overrideStart, overrideEnd, detourBlockId) {
    const startDate = overrideStart ?? block.startDate;
    const endDate = overrideEnd ?? block.endDate;
    const enableAuto = block.enableAutoTimeLogs ? 1 : 0;

    // Detour children don't carry their own isTimedShift/shiftStartTime/shiftDurationHours
    // (block.isTimedShift etc. are simply undefined for them, per detourChildSchema) — their
    // own row's shift columns stay at defaults; the generator/availability code always looks
    // up the PARENT detour block's shift pattern for children, never the child row's own.
    const quantity = await resolveBlockQuantity(tx, block);
    const [res] = await tx.execute(`
        INSERT INTO \`assignment_blocks\`
        (assignmentId, blockType, vehicleId, operatorId, withOperator, workType, isBillable,
         materialId, labourTypeId, quantity, detourBlockId,
         startDate, endDate, billingCycle, enableAutoTimeLogs, plannedOvertimeHours,
         includeWeekendsForAutoLogs, isTimedShift, shiftStartTime, shiftDurationHours,
         status, createdAt, updatedAt)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', NOW(), NOW())
    `, [
        assignmentId,
        block.blockType ?? "VEHICLE",
        block.vehicleId ?? null,
        normalizeOperatorId(block),
        block.withOperator ? 1 : 0,
        block.workType ?? null,
        block.materialId ?? null,
        block.labourTypeId ?? null,
        quantity,
        detourBlockId ?? null,
        startDate,
        endDate,
        block.billingCycle ?? null,
        enableAuto,
        block.plannedOvertimeHours ?? 0,
        block.includeWeekendsForAutoLogs ? 1 : 0,
        block.isTimedShift ? 1 : 0,
        block.shiftStartTime ?? null,
        block.shiftDurationHours ?? null,
    ]);

    const blockId = res.insertId;
    return blockId;
}
