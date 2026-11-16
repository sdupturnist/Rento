import { resolveBlockQuantity } from "@/app/lib/labour-mode";
import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { resolveBundlePrice } from "@/app/lib/bundle-price";
import { getAssignmentDeleteBlocker, findLockedLogTimesheetsForBlocks, trimAutoLogsOutsideRanges, assertPlannedOvertimeFits } from "@/app/lib/booking-guards";
import { z } from "zod";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { AppError } from "@/app/lib/errors";
import { isValidShiftDuration, isValidShiftTimeString } from "@/app/lib/shift-utils";
import { isOperatorLive, normalizeOperatorId } from "@/app/lib/availability";
import { ensureAssignmentBlockShiftColumns } from "@/app/lib/assignment-block-columns";
import { deleteFilesByUrl } from "@/app/lib/storage";
import { isSafeUploadUrl } from "@/app/lib/file-storage";
import { zodErrorBody } from "@/app/lib/zod-response";
import { endsBeforeStartDay } from "@/app/lib/field-limits";
import { ensureAssignmentQuoteColumn, assignmentQuoteError, normalizeQuoteId } from "@/app/lib/assignment-quote";

const attachmentSchema = z.object({
    id: z.coerce.number().optional(),
    name: z.string().min(1),
    // Must be a same-origin /api/uploads/... path from our own upload endpoint — an unrestricted
    // string here is a stored-XSS vector (e.g. a javascript: URL) once rendered in a plain <a href>.
    url: z.string().min(1).refine(isSafeUploadUrl, "Invalid attachment URL"),
    remarks: z.string().optional().nullable(),
});

const detourChildSchema = z.object({
    id: z.coerce.number().optional(),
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

const assignmentBlockSchema = z.object({
    id: z.coerce.number().optional(),
    blockType: z.enum(["VEHICLE", "OPERATOR", "MATERIAL", "LABOUR", "DETOUR"]).default("VEHICLE"),
    vehicleId: z.coerce.number().nullable().optional(),
    operatorId: z.coerce.number().nullable().optional(),
    withOperator: z.coerce.boolean().default(false),
    workType: z.string().nullable().optional(),
    materialId: z.coerce.number().nullable().optional(),
    labourTypeId: z.coerce.number().nullable().optional(),
    quantity: z.coerce.number().nullable().optional(),
    detourTemplateId: z.coerce.number().nullable().optional(),
    defaultHours: z.coerce.number().nullable().optional(),
    bundleBilling: z.coerce.boolean().default(false),
    bundlePrice: z.coerce.number().nullable().optional(),
    detourChildren: z.array(detourChildSchema).optional(),
    startDate: z.string().transform((val) => new Date(val)),
    endDate: z.string().transform((val) => new Date(val)),
    billingCycle: z.enum(["HOURLY", "DAILY"]).nullable().optional(),
    enableAutoTimeLogs: z.coerce.boolean().default(true),
    plannedOvertimeHours: z.coerce.number().default(0),
    includeWeekendsForAutoLogs: z.coerce.boolean().default(false),
    status: z.enum(["ACTIVE", "COMPLETED", "STOPPED"]).optional(),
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
});

const updateAssignmentSchema = z.object({
    customerId: z.coerce.number().nullable().optional(),
    projectId: z.coerce.number().nullable().optional(),
    // Optional linked quotation; omitted (undefined) keeps the stored link.
    quoteId: z.coerce.number().nullable().optional(),
    isInternal: z.coerce.boolean().default(false),
    startDate: z.string().transform((val) => new Date(val)),
    endDate: z.string().transform((val) => new Date(val)),
    billingCycle: z.enum(["HOURLY", "DAILY"]),
    status: z.enum(["DRAFT", "ACTIVE", "COMPLETED"]),
    enableAutoTimeLogs: z.coerce.boolean().default(true),
    blocks: z.array(assignmentBlockSchema).min(1),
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

const partialUpdateSchema = z.object({
    status: z.enum(["DRAFT", "ACTIVE", "COMPLETED"]),
});

export async function GET(request, { params }) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canView = await verifySessionPermission(session, "Assignment", "List View");
    if (!canView)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt((await params).id);
    if (isNaN(id)) return NextResponse.json({ message: "Invalid ID" }, { status: 400 });
    await ensureAssignmentQuoteColumn();
    const [aRows] = await dbTenant(`
        SELECT a.*, c.companyName as customer_companyName, p.name as project_name,
               q.quoteNumber as quote_quoteNumber, q.revision as quote_revision
        FROM \`assignments\` a
        LEFT JOIN \`customers\` c ON c.id = a.customerId
        LEFT JOIN \`projects\` p ON p.id = a.projectId
        LEFT JOIN \`quotes\` q ON q.id = a.quoteId
        WHERE a.id = ? LIMIT 1
    `, [id]);

    if (!aRows || aRows.length === 0)
        return NextResponse.json({ message: "Assignment not found" }, { status: 404 });

    const aRow = aRows[0];
    // Fetch top-level blocks (non-children)
    const [blocks] = await dbTenant(`
        SELECT b.*,
               v.vehicleCode, v.regNo,
               o.name AS operator_name, o.operatorCode AS operator_code,
               m.name AS material_name, m.materialCode,
               l.labourType, l.labourCode, l.labourMode,
               dt.name AS detourTemplate_name, dt.templateCode
        FROM \`assignment_blocks\` b
        LEFT JOIN \`vehicles\` v ON v.id = b.vehicleId
        LEFT JOIN \`operators\` o ON o.id = b.operatorId
        LEFT JOIN \`materials\` m ON m.id = b.materialId
        LEFT JOIN \`labours\` l ON l.id = b.labourTypeId
        LEFT JOIN \`detour_service_templates\` dt ON dt.id = b.detourTemplateId
        WHERE b.assignmentId = ? AND b.detourBlockId IS NULL
        ORDER BY b.startDate ASC
    `, [id]);
    const [attachments] = await dbTenant(`SELECT * FROM \`assignment_attachments\` WHERE assignmentId = ?`, [id]);

    const enrichedBlocks = await Promise.all((blocks || []).map(async (b) => {
        // For DETOUR blocks, also fetch children
        let detourChildren = [];
        if (b.blockType === "DETOUR") {
            const [children] = await dbTenant(`
                SELECT c.*,
                       v.vehicleCode, v.regNo,
                       o.name AS operator_name, o.operatorCode AS operator_code,
                       m.name AS material_name,
                       l.labourType, l.labourMode
                FROM \`assignment_blocks\` c
                LEFT JOIN \`vehicles\` v ON v.id = c.vehicleId
                LEFT JOIN \`operators\` o ON o.id = c.operatorId
                LEFT JOIN \`materials\` m ON m.id = c.materialId
                LEFT JOIN \`labours\` l ON l.id = c.labourTypeId
                WHERE c.detourBlockId = ?
                ORDER BY c.blockType, c.startDate ASC
            `, [b.id]);
            detourChildren = (children || []).map(c => ({
                ...c,
                vehicle: c.vehicleId ? { id: c.vehicleId, vehicleCode: c.vehicleCode, regNo: c.regNo } : null,
                operator: isOperatorLive(c) ? { id: c.operatorId, name: c.operator_name, operatorCode: c.operator_code } : null,
                material: c.materialId ? { id: c.materialId, name: c.material_name } : null,
                labour: c.labourTypeId ? { id: c.labourTypeId, labourType: c.labourType, labourMode: c.labourMode } : null,
            }));
        }

        return {
            ...b,
            vehicle: b.vehicleId ? { id: b.vehicleId, vehicleCode: b.vehicleCode, regNo: b.regNo } : null,
            operator: isOperatorLive(b) ? { id: b.operatorId, name: b.operator_name, operatorCode: b.operator_code } : null,
            material: b.materialId ? { id: b.materialId, name: b.material_name, materialCode: b.materialCode } : null,
            labour: b.labourTypeId ? { id: b.labourTypeId, labourType: b.labourType, labourCode: b.labourCode, labourMode: b.labourMode } : null,
            detourTemplate: b.detourTemplateId ? { id: b.detourTemplateId, name: b.detourTemplate_name, templateCode: b.templateCode } : null,
            detourChildren,
        };
    }));

    return NextResponse.json({
        ...aRow,
        customer: aRow.customerId ? { id: aRow.customerId, companyName: aRow.customer_companyName } : null,
        project: aRow.projectId ? { id: aRow.projectId, name: aRow.project_name } : null,
        quote: aRow.quoteId ? { id: aRow.quoteId, quoteNumber: aRow.quote_quoteNumber, revision: aRow.quote_revision } : null,
        blocks: enrichedBlocks,
        attachments: attachments || [],
    });
}

export async function PUT(request, { params }) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canEdit = await verifySessionPermission(session, "Assignment", "Edit");
    if (!canEdit)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt((await params).id);
    if (isNaN(id)) return NextResponse.json({ message: "Invalid ID" }, { status: 400 });
    try {
        const canSplit = true;

        await ensureAssignmentBlockShiftColumns();
        await ensureAssignmentQuoteColumn();

        const body = await request.json();
        const parsed = updateAssignmentSchema.parse(body);
        const data = {
            ...parsed,
            enableAutoTimeLogs: parsed.enableAutoTimeLogs,
            blocks: parsed.blocks.map((block) => ({
                ...block,
                enableAutoTimeLogs: block.enableAutoTimeLogs,
            })),
        };

        await assertPlannedOvertimeFits(data.blocks, data.projectId);

        // --- Block: Vehicle Under Maintenance ---
        const vehicleIds = data.blocks.flatMap(b =>
            b.blockType === "DETOUR"
                ? (b.detourChildren || []).map(c => c.vehicleId).filter(Boolean)
                : b.vehicleId ? [b.vehicleId] : []
        );
        if (vehicleIds.length > 0) {
            const placeholders = vehicleIds.map(() => '?').join(',');
            const [maintenanceVehicles] = await dbTenant(
                `SELECT id, vehicleCode FROM \`vehicles\` WHERE id IN (${placeholders}) AND status = 'UNDER_MAINTENANCE'`,
                vehicleIds
            );
            if (maintenanceVehicles && maintenanceVehicles.length > 0) {
                const codes = maintenanceVehicles.map(v => v.vehicleCode).join(", ");
                return NextResponse.json({ message: `Cannot assign vehicles under maintenance: ${codes}` }, { status: 400 });
            }
        }

        // Validate all block dates fall within assignment date range
        for (const block of data.blocks) {
            if (block.startDate < data.startDate || block.endDate > data.endDate) {
                return NextResponse.json(
                    { message: "Block dates must fall within the assignment date range." },
                    { status: 400 }
                );
            }
        }

        // Fetch existing assignment with blocks (top-level only)
        const [existRows] = await dbTenant(`SELECT * FROM \`assignments\` WHERE id = ? LIMIT 1`, [id]);
        if (!existRows || existRows.length === 0)
            return NextResponse.json({ message: "Assignment not found" }, { status: 404 });
        const existingAssignment = existRows[0];

        // Linked quotation: undefined = keep, null/0 = unlink, id = validate against customer/project.
        data.quoteId = data.isInternal
            ? null
            : (parsed.quoteId === undefined ? (existingAssignment.quoteId ?? null) : normalizeQuoteId(parsed.quoteId));
        const quoteErr = await assignmentQuoteError({
            quoteId: data.quoteId, customerId: data.customerId, projectId: data.projectId,
            isInternal: data.isInternal,
        });
        if (quoteErr) return NextResponse.json({ message: quoteErr }, { status: 400 });

        // A COMPLETED assignment is frozen: only a reopen (this save moving it out of COMPLETED, or
        // the status-only PATCH) is accepted — content edits would silently change closed work.
        if (existingAssignment.status === "COMPLETED" && data.status === "COMPLETED") {
            return NextResponse.json(
                { message: "This assignment is COMPLETED and can't be edited. Reopen it (change the status) first." },
                { status: 409 }
            );
        }

        // Customer / project / internal flag are frozen once any time log exists: logs copy them at
        // creation and timesheets/invoices group by them, so changing the header would split the
        // assignment's billing across two customers/projects.
        const scopeChanged =
            Number(existingAssignment.customerId ?? 0) !== Number(data.customerId ?? 0) ||
            Number(existingAssignment.projectId ?? 0) !== Number(data.projectId ?? 0) ||
            (existingAssignment.isInternal ? 1 : 0) !== (data.isInternal ? 1 : 0);
        if (scopeChanged) {
            const [[logCount]] = await dbTenant(`SELECT COUNT(*) AS cnt FROM \`daily_time_logs\` WHERE assignmentId = ?`, [id]);
            if (Number(logCount?.cnt) > 0) {
                return NextResponse.json(
                    { message: "Cannot change the customer or project: this assignment already has time logs. Delete its time logs first (or create a new assignment)." },
                    { status: 409 }
                );
            }
        }

        // Fetch all existing blocks (both top-level and children)
        const [existBlocks] = await dbTenant(`SELECT * FROM \`assignment_blocks\` WHERE assignmentId = ?`, [id]);
        const existingBlocks = existBlocks || [];

        // Batch check which blocks have time logs in a single query
        let blocksWithLogsSet = new Set();
        if (existingBlocks.length > 0) {
            const blockIds = existingBlocks.map(b => b.id);
            const placeholders = blockIds.map(() => "?").join(",");
            const [dtlRows] = await dbTenant(
                `SELECT DISTINCT assignmentBlockId FROM \`daily_time_logs\` WHERE assignmentBlockId IN (${placeholders})`,
                blockIds
            );
            blocksWithLogsSet = new Set((dtlRows || []).map(r => r.assignmentBlockId));
        }
        const existingBlocksWithLogs = existingBlocks.map(b => ({ ...b, hasTimeLogs: blocksWithLogsSet.has(b.id) }));

        // --- Block: Protect blocks with time logs from vehicle/operator change ---
        if (canSplit) {
            const blocksToProtect = data.blocks.flatMap(b =>
                b.blockType === "DETOUR" ? (b.detourChildren || []) : [b]
            );
            for (const block of blocksToProtect) {
                if (block.id) {
                    const oldBlock = existingBlocksWithLogs.find(b => b.id === block.id);
                    if (oldBlock && oldBlock.hasTimeLogs) {
                        const oldVehicleId = oldBlock.vehicleId ?? null;
                        const newVehicleId = block.vehicleId ?? null;
                        const oldOperatorId = oldBlock.operatorId ?? null;
                        const newOperatorId = block.operatorId ?? null;

                        if (newVehicleId !== oldVehicleId || newOperatorId !== oldOperatorId) {
                            return NextResponse.json(
                                { message: "Cannot modify vehicle or operator for a block that already has time logs. Use Replace/Change from the Assignment View page instead." },
                                { status: 400 }
                            );
                        }
                    }
                }
            }
        }

        // Collect all incoming top-level block IDs (exclude DETOUR children which are re-created)
        const existingTopLevelIds = existingBlocks.filter(b => !b.detourBlockId).map(b => b.id);
        const incomingTopLevelIds = data.blocks.map(b => b.id).filter(Boolean);
        const blocksToDelete = existingTopLevelIds.filter(bid => !incomingTopLevelIds.includes(bid));

        const { validateAssignmentBlocks, lockAssignmentResources } = await import("@/app/lib/availability");

        const [oldAttachRows] = await dbTenant(`SELECT url FROM \`assignment_attachments\` WHERE assignmentId = ?`, [id]);
        const oldAttachUrls = (oldAttachRows || []).map((a) => a.url).filter(Boolean);

        await withTenantTransaction(async (tx) => {
            // Lock resource rows first, then validate availability — both must run
            // inside this transaction so concurrent bookings can't double-allocate
            // the same vehicle/operator/material/labour on the same date (TOCTOU).
            await lockAssignmentResources(tx, data.blocks);

            // Expired-registration rule (same as the UI pickers) - only for vehicles NEWLY added
            // to this assignment, so editing a live booking whose vehicle has since lapsed
            // (attach a file, extend a date, ...) keeps working.
            const { assertVehiclesRegistrationValid } = await import("@/app/lib/duplicate-guards");
            const alreadyBooked = new Set(existingBlocks.map(b => Number(b.vehicleId)).filter(Boolean));
            await assertVehiclesRegistrationValid(tx, data.blocks.flatMap(b =>
                b.blockType === "DETOUR"
                    ? (b.detourChildren || []).map(c => c.vehicleId)
                    : [b.vehicleId]
            ).filter(vid => vid && !alreadyBooked.has(Number(vid))));

            await validateAssignmentBlocks(data.blocks, id, tx);

            // Removing a block cascades its time logs — refuse if any of them is frozen in an
            // approved/invoiced timesheet (children included).
            if (blocksToDelete.length > 0) {
                const removedIds = existingBlocks.filter(b => blocksToDelete.includes(b.id) || blocksToDelete.includes(b.detourBlockId)).map(b => b.id);
                const lockedCodes = await findLockedLogTimesheetsForBlocks(tx, removedIds);
                if (lockedCodes.length > 0) {
                    throw new AppError(`Cannot remove a block whose time logs are part of timesheet(s) ${lockedCodes.join(", ")}.`, 409);
                }
            }

            // Delete removed top-level blocks and all their children
            for (const blockId of blocksToDelete) {
                // Delete children first
                const [childBlocks] = await tx.execute(`SELECT id FROM \`assignment_blocks\` WHERE detourBlockId = ?`, [blockId]);
                for (const child of childBlocks || []) {
                    await tx.execute(`DELETE FROM \`daily_time_logs\` WHERE assignmentBlockId = ?`, [child.id]);
                    await tx.execute(`DELETE FROM \`assignment_blocks\` WHERE id = ?`, [child.id]);
                }
                await tx.execute(`DELETE FROM \`assignment_blocks\` WHERE id = ?`, [blockId]);
            }

            for (const block of data.blocks) {
                if (block.id && existingTopLevelIds.includes(block.id)) {
                    // Update existing top-level block
                    const oldBlock = existingBlocksWithLogs.find(b => b.id === block.id);

                    // Sync time logs for VEHICLE blocks if resources changed
                    if (block.blockType === "VEHICLE" && oldBlock) {
                        const tlFields = [];
                        const tlVals = [];
                        if (block.vehicleId !== oldBlock.vehicleId && block.vehicleId != null) {
                            tlFields.push("vehicleId = ?"); tlVals.push(block.vehicleId);
                        }
                        if (block.operatorId !== oldBlock.operatorId) {
                            tlFields.push("operatorId = ?"); tlVals.push(block.operatorId ?? null);
                        }
                        if (tlFields.length > 0) {
                            await tx.execute(
                                `UPDATE \`daily_time_logs\` SET ${tlFields.join(", ")} WHERE assignmentBlockId = ?`,
                                [...tlVals, block.id]
                            );
                        }
                    }

                    const blockQuantity = await resolveBlockQuantity(tx, block);
                    const blockBundlePrice = await resolveBundlePrice(tx, block);
                    await tx.execute(`
                        UPDATE \`assignment_blocks\` SET
                          blockType = ?, vehicleId = ?, operatorId = ?, withOperator = ?, workType = ?,
                          materialId = ?, labourTypeId = ?, quantity = ?,
                          detourTemplateId = ?, defaultHours = ?, bundleBilling = ?, bundlePrice = ?,
                          startDate = ?, endDate = ?, billingCycle = ?,
                          enableAutoTimeLogs = ?, plannedOvertimeHours = ?, includeWeekendsForAutoLogs = ?,
                          isTimedShift = ?, shiftStartTime = ?, shiftDurationHours = ?,
                          updatedAt = NOW()
                        WHERE id = ?
                    `, [
                        block.blockType ?? "VEHICLE",
                        block.vehicleId ?? null, normalizeOperatorId(block), block.withOperator ? 1 : 0, block.workType ?? null,
                        block.materialId ?? null, block.labourTypeId ?? null, blockQuantity,
                        block.detourTemplateId ?? null, block.defaultHours ?? null, block.bundleBilling ? 1 : 0, blockBundlePrice,
                        block.startDate, block.endDate, block.billingCycle ?? null,
                        block.enableAutoTimeLogs ? 1 : 0, block.plannedOvertimeHours ?? 0, block.includeWeekendsForAutoLogs ? 1 : 0,
                        block.isTimedShift ? 1 : 0, block.shiftStartTime ?? null, block.shiftDurationHours ?? null,
                        block.id,
                    ]);

                    // For DETOUR: reconcile children in place (mirrors top-level block handling above) —
                    // matched children are UPDATEd (preserving id/status so STOPPED/COMPLETED children
                    // aren't silently reset and their daily_time_logs aren't cascade-deleted), only
                    // children actually removed from the form are deleted, only new ones are inserted.
                    if (block.blockType === "DETOUR") {
                        const existingChildren = existingBlocksWithLogs.filter(b => b.detourBlockId === block.id);
                        const incomingChildIds = (block.detourChildren || []).map(c => c.id).filter(Boolean);
                        const childrenToDelete = existingChildren.filter(c => !incomingChildIds.includes(c.id));
                        const lockedChildCodes = await findLockedLogTimesheetsForBlocks(tx, childrenToDelete.map(c => c.id));
                        if (lockedChildCodes.length > 0) {
                            throw new AppError(`Cannot remove a detour slot whose time logs are part of timesheet(s) ${lockedChildCodes.join(", ")}.`, 409);
                        }

                        for (const child of childrenToDelete) {
                            await tx.execute(`DELETE FROM \`daily_time_logs\` WHERE assignmentBlockId = ?`, [child.id]);
                            await tx.execute(`DELETE FROM \`assignment_blocks\` WHERE id = ?`, [child.id]);
                        }

                        for (const child of block.detourChildren || []) {
                            const oldChild = child.id ? existingChildren.find(c => c.id === child.id) : null;
                            if (oldChild) {
                                if (child.blockType === "VEHICLE") {
                                    const tlFields = [];
                                    const tlVals = [];
                                    if (child.vehicleId !== oldChild.vehicleId && child.vehicleId != null) {
                                        tlFields.push("vehicleId = ?"); tlVals.push(child.vehicleId);
                                    }
                                    if (child.operatorId !== oldChild.operatorId) {
                                        tlFields.push("operatorId = ?"); tlVals.push(child.operatorId ?? null);
                                    }
                                    if (tlFields.length > 0) {
                                        await tx.execute(
                                            `UPDATE \`daily_time_logs\` SET ${tlFields.join(", ")} WHERE assignmentBlockId = ?`,
                                            [...tlVals, oldChild.id]
                                        );
                                    }
                                }
                                const childQuantity = await resolveBlockQuantity(tx, child);
                                await tx.execute(`
                                    UPDATE \`assignment_blocks\` SET
                                      blockType = ?, vehicleId = ?, operatorId = ?, withOperator = ?, workType = ?,
                                      materialId = ?, labourTypeId = ?, quantity = ?,
                                      startDate = ?, endDate = ?, billingCycle = ?,
                                      enableAutoTimeLogs = ?, plannedOvertimeHours = ?, includeWeekendsForAutoLogs = ?,
                                      updatedAt = NOW()
                                    WHERE id = ?
                                `, [
                                    child.blockType ?? "VEHICLE",
                                    child.vehicleId ?? null, normalizeOperatorId(child), child.withOperator ? 1 : 0, child.workType ?? null,
                                    child.materialId ?? null, child.labourTypeId ?? null, childQuantity,
                                    block.startDate, block.endDate, child.billingCycle ?? null,
                                    child.enableAutoTimeLogs ? 1 : 0, child.plannedOvertimeHours ?? 0, child.includeWeekendsForAutoLogs ? 1 : 0,
                                    oldChild.id,
                                ]);
                            } else {
                                await insertBlockInTx(tx, id, child, block.startDate, block.endDate, block.id);
                            }
                        }
                    }
                } else {
                    // Create new block
                    if (block.blockType === "DETOUR") {
                        const newBundlePrice = await resolveBundlePrice(tx, block);
                        const [detourRes] = await tx.execute(`
                            INSERT INTO \`assignment_blocks\`
                            (assignmentId, blockType, detourTemplateId, withOperator, startDate, endDate, defaultHours,
                             plannedOvertimeHours, bundleBilling, bundlePrice, billingCycle, enableAutoTimeLogs,
                             includeWeekendsForAutoLogs, isTimedShift, shiftStartTime, shiftDurationHours,
                             status, createdAt, updatedAt)
                            VALUES (?, 'DETOUR', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', NOW(), NOW())
                        `, [
                            id, block.detourTemplateId ?? null, block.withOperator ? 1 : 0, block.startDate, block.endDate,
                            block.defaultHours ?? 8, block.plannedOvertimeHours ?? 0,
                            block.bundleBilling ? 1 : 0, newBundlePrice, block.billingCycle ?? null,
                            block.enableAutoTimeLogs ? 1 : 0,
                            block.includeWeekendsForAutoLogs ? 1 : 0,
                            block.isTimedShift ? 1 : 0, block.shiftStartTime ?? null, block.shiftDurationHours ?? null,
                        ]);
                        const detourBlockId = detourRes.insertId;
                        for (const child of block.detourChildren || []) {
                            await insertBlockInTx(tx, id, child, block.startDate, block.endDate, detourBlockId);
                        }
                    } else {
                        await insertBlockInTx(tx, id, block, null, null, null);
                    }
                }
            }

            // Update assignment header
            await tx.execute(`DELETE FROM \`assignment_attachments\` WHERE assignmentId = ?`, [id]);
            await tx.execute(`
                UPDATE \`assignments\` SET
                customerId = ?, projectId = ?, quoteId = ?, isInternal = ?,
                startDate = ?, endDate = ?, billingCycle = ?,
                status = ?, enableAutoTimeLogs = ?, updatedAt = NOW()
                WHERE id = ?
            `, [
                data.customerId ?? null, data.projectId ?? null, data.quoteId ?? null, data.isInternal ? 1 : 0,
                data.startDate, data.endDate, data.billingCycle,
                data.status, data.enableAutoTimeLogs ? 1 : 0, id,
            ]);

            if (data.attachments?.length > 0) {
                for (const att of data.attachments) {
                    await tx.execute(
                        `INSERT INTO \`assignment_attachments\` (assignmentId, name, url, remarks, createdAt) VALUES (?, ?, ?, ?, NOW())`,
                        [id, att.name, att.url, att.remarks || null]
                    );
                }
            }
        });

        const newAttachUrls = new Set((data.attachments || []).map((a) => a.url).filter(Boolean));
        const removedAttachUrls = oldAttachUrls.filter((u) => !newAttachUrls.has(u));
        if (removedAttachUrls.length > 0) {
            await deleteFilesByUrl(removedAttachUrls);
        }

        // Clean up auto-generated time logs that now fall outside THEIR block's range (or the
        // assignment range) — per block, and never touching manually edited logs or logs in an
        // approved/invoiced timesheet. Runs on every save since a block can shrink on its own.
        await trimAutoLogsOutsideRanges(id, data.startDate, data.endDate);

        // Trigger time log generation (non-blocking)
        try {
            const { generateDailyTimeLogs } = await import("@/app/services/timeLogGenerator");
            await generateDailyTimeLogs({ assignmentId: id, triggerSource: "UPDATE" });
        } catch (genError) {
            console.error("Failed to auto-generate time logs after assignment update:", genError);
        }

        // Refetch updated assignment for response
        const [updRows] = await dbTenant(`SELECT assignmentCode FROM \`assignments\` WHERE id = ? LIMIT 1`, [id]);
        await logActivity("ASSIGNMENT", id, "UPDATE", `Assignment ${updRows[0]?.assignmentCode} updated`);

        return NextResponse.json({ id, message: "Assignment updated successfully" });
    } catch (error) {
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        if (error instanceof AppError)
            return NextResponse.json({ message: error.message }, { status: error.status });
        console.error("Error updating assignment:", error);
        return NextResponse.json({ message: "Error updating assignment" }, { status: 500 });
    }
}

async function insertBlockInTx(tx, assignmentId, block, overrideStart, overrideEnd, detourBlockId) {
    const startDate = overrideStart ?? block.startDate;
    const endDate = overrideEnd ?? block.endDate;
    const enableAuto = block.enableAutoTimeLogs ? 1 : 0;
    // Detour children don't carry their own isTimedShift/shiftStartTime/shiftDurationHours
    // (undefined on child objects, per detourChildSchema) — mirrors insertBlock() in
    // api/assignments/route.js. The generator/availability code always looks up the
    // PARENT detour block's shift pattern for children, never the child row's own.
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
        block.vehicleId ?? null, normalizeOperatorId(block), block.withOperator ? 1 : 0, block.workType ?? null,
        block.materialId ?? null, block.labourTypeId ?? null, quantity,
        detourBlockId ?? null,
        startDate, endDate, block.billingCycle ?? null,
        enableAuto,
        block.plannedOvertimeHours ?? 0, block.includeWeekendsForAutoLogs ? 1 : 0,
        block.isTimedShift ? 1 : 0, block.shiftStartTime ?? null, block.shiftDurationHours ?? null,
    ]);
    const blockId = res.insertId;
    return blockId;
}

export async function PATCH(request, { params }) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canEdit = await verifySessionPermission(session, "Assignment", "Edit");
    if (!canEdit)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt((await params).id);
    if (isNaN(id)) return NextResponse.json({ message: "Invalid ID" }, { status: 400 });
    try {
        const body = await request.json();
        const data = partialUpdateSchema.parse(body);

        const [curRows] = await dbTenant(`SELECT id, status FROM \`assignments\` WHERE id = ? LIMIT 1`, [id]);
        if (!curRows || curRows.length === 0)
            return NextResponse.json({ message: "Assignment not found" }, { status: 404 });

        if (curRows[0].status === "COMPLETED" && data.status !== "COMPLETED") {
            // Re-opening takes the resources back (conflict queries only look at ACTIVE/DRAFT
            // assignments, so COMPLETED released them): run the same lock + availability
            // validation as a normal save, inside one transaction, before flipping the status.
            const { validateAssignmentBlocks, lockAssignmentResources } = await import("@/app/lib/availability");
            const { buildReopenValidationBlocks } = await import("@/app/lib/duplicate-guards");
            const [blockRows] = await dbTenant(`SELECT * FROM \`assignment_blocks\` WHERE assignmentId = ?`, [id]);
            const blocks = buildReopenValidationBlocks(blockRows);
            await withTenantTransaction(async (tx) => {
                await lockAssignmentResources(tx, blocks);
                const [[fresh] = []] = await tx.execute(`SELECT status FROM \`assignments\` WHERE id = ? FOR UPDATE`, [id]);
                if (!fresh || fresh.status !== "COMPLETED") {
                    throw new AppError("This assignment's status changed while you were re-opening it. Reload and try again.", 409);
                }
                await validateAssignmentBlocks(blocks, id, tx);
                await tx.execute(`UPDATE \`assignments\` SET status = ?, updatedAt = NOW() WHERE id = ?`, [data.status, id]);
            });
        } else {
            await dbTenant(`UPDATE \`assignments\` SET status = ?, updatedAt = NOW() WHERE id = ?`, [data.status, id]);
        }
        const [rows] = await dbTenant(`SELECT assignmentCode FROM \`assignments\` WHERE id = ? LIMIT 1`, [id]);

        await logActivity("ASSIGNMENT", id, "UPDATE", `Assignment status updated to ${data.status}`);
        return NextResponse.json({ id, assignmentCode: rows[0]?.assignmentCode, status: data.status });
    } catch (error) {
        if (error instanceof z.ZodError)
            return NextResponse.json(zodErrorBody(error, "Validation error"), { status: 400 });
        if (error instanceof AppError)
            return NextResponse.json({ message: error.message }, { status: error.status });
        console.error("Error updating assignment status:", error);
        return NextResponse.json({ message: "Error updating assignment" }, { status: 500 });
    }
}

export async function DELETE(request, { params }) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const canDelete = await verifySessionPermission(session, "Assignment", "Delete");
    if (!canDelete)
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });

    const id = parseInt((await params).id);
    if (isNaN(id)) return NextResponse.json({ message: "Invalid ID" }, { status: 400 });
    try {
        const [aRows] = await dbTenant(`SELECT id, status FROM \`assignments\` WHERE id = ? LIMIT 1`, [id]);
        if (!aRows || aRows.length === 0)
            return NextResponse.json({ message: "Assignment not found" }, { status: 404 });

        // "If there is a reference it cannot be deleted": COMPLETED assignments and anything
        // referenced by a timesheet/invoice (or with logs frozen in an approved/invoiced
        // timesheet) are kept. Only unreferenced draft logs cascade away with the assignment.
        const deleteBlocker = await getAssignmentDeleteBlocker(id, aRows[0].status);
        if (deleteBlocker)
            return NextResponse.json({ message: deleteBlocker }, { status: 409 });

        // Cascade-delete: blocks → block attachments, time logs, then assignment
        const [blocks] = await dbTenant(`SELECT id FROM \`assignment_blocks\` WHERE assignmentId = ?`, [id]);
        const [attachRows] = await dbTenant(`SELECT url FROM \`assignment_attachments\` WHERE assignmentId = ?`, [id]);
        const attachUrls = (attachRows || []).map((a) => a.url).filter(Boolean);

        await withTenantTransaction(async (tx) => {
            for (const b of (blocks || [])) {
                await tx.execute(`DELETE FROM \`daily_time_logs\` WHERE assignmentBlockId = ?`, [b.id]);
                await tx.execute(`DELETE FROM \`assignment_blocks\` WHERE id = ?`, [b.id]);
            }
            await tx.execute(`DELETE FROM \`assignment_attachments\` WHERE assignmentId = ?`, [id]);
            await tx.execute(`DELETE FROM \`assignments\` WHERE id = ?`, [id]);
        });

        if (attachUrls.length > 0) {
            await deleteFilesByUrl(attachUrls);
        }

        await logActivity("ASSIGNMENT", id, "DELETE", `Assignment ID ${id} deleted`);
        return NextResponse.json({ message: "Assignment deleted successfully" });
    } catch (error) {
        console.error("Error deleting assignment:", error);
        return NextResponse.json({ message: "Error deleting assignment" }, { status: 500 });
    }
}
