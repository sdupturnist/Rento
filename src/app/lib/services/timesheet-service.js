import { dbTenant } from "@/app/lib/db";
import { escapeLike } from "@/app/lib/sql-like";

export async function getTimesheets(filters = {}) {
    const conditions = [];
    const params = [];

    if (filters.customerId) { conditions.push("ts.customerId = ?"); params.push(filters.customerId); }
    if (filters.projectId) { conditions.push("ts.projectId = ?"); params.push(filters.projectId); }
    if (filters.status) {
        if (Array.isArray(filters.status)) {
            conditions.push(`ts.status IN (${filters.status.map(() => "?").join(",")})`);
            params.push(...filters.status);
        } else {
            conditions.push("ts.status = ?");
            params.push(filters.status);
        }
    }
    if (filters.uninvoiced) { conditions.push("ts.status != 'INVOICED' AND ts.approvedAt IS NOT NULL AND ts.isInternal = 0"); }
    if (filters.periodStart) { conditions.push("ts.periodStart >= ?"); params.push(filters.periodStart); }
    if (filters.periodEnd) { conditions.push("ts.periodEnd <= ?"); params.push(filters.periodEnd); }
    if (filters.search) {
        conditions.push("(ts.timesheetCode LIKE ? OR c.companyName LIKE ?)");
        const s = `%${escapeLike(filters.search)}%`;
        params.push(s, s);
    }

    const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";

    const page = Number(filters.page || 0);
    const perPage = Math.min(Math.max(Number(filters.perPage) || 25, 1), 100);
    let total = null;
    let limitStr = "";
    if (page > 0) {
        const [[countRow]] = await dbTenant(`
            SELECT COUNT(*) as total
            FROM \`timesheets\` ts
            LEFT JOIN \`customers\` c ON c.id = ts.customerId
            LEFT JOIN \`projects\` p ON p.id = ts.projectId
            ${where}
        `, params);
        total = Number(countRow.total);
        const offset = (page - 1) * perPage;
        limitStr = ` LIMIT ${perPage} OFFSET ${offset}`;
    }

    const [timesheets] = await dbTenant(`
        SELECT ts.*,
               c.companyName as customer_companyName,
               p.name as project_name
        FROM \`timesheets\` ts
        LEFT JOIN \`customers\` c ON c.id = ts.customerId
        LEFT JOIN \`projects\` p ON p.id = ts.projectId
        ${where}
        ORDER BY ts.createdAt DESC${limitStr}
    `, params);

    const tsIds = (timesheets || []).map(ts => ts.id);
    let aggMap = {};
    if (tsIds.length > 0) {
        const placeholders = tsIds.map(() => "?").join(",");
        const [aggRows] = await dbTenant(`
            SELECT
                timesheetId,
                COUNT(DISTINCT CASE WHEN blockType = 'VEHICLE' OR blockType IS NULL THEN vehicleId END) as uniqueVehicles,
                COUNT(DISTINCT CASE WHEN operatorId IS NOT NULL THEN operatorId END) as uniqueOperators,
                SUM(CASE WHEN blockType = 'OPERATOR' AND vehicleId IS NOT NULL THEN 0 ELSE totalHours END) as totalHours,
                SUM(calculatedAmount) as totalAmount
            FROM \`timesheet_lines\`
            WHERE timesheetId IN (${placeholders})
            GROUP BY timesheetId
        `, tsIds);
        for (const row of aggRows || []) {
            aggMap[row.timesheetId] = row;
        }
    }

    // Fetched ungrouped (no GROUP_CONCAT) so each timesheet's linked assignments are
    // available both as a joined display string (assignmentCodes, unchanged) and as a
    // structured {id, assignmentCode} array (assignments) — the latter is what lets the
    // Timesheets list link each code to its own assignment quick-view popup.
    let assignmentCodesMap = {};
    let assignmentsMap = {};
    if (tsIds.length > 0) {
        const placeholders = tsIds.map(() => "?").join(",");
        const [assignRows] = await dbTenant(`
            SELECT ta.timesheetId, a.id as assignmentId, a.assignmentCode
            FROM \`timesheet_assignments\` ta
            JOIN \`assignments\` a ON a.id = ta.assignmentId
            WHERE ta.timesheetId IN (${placeholders})
            ORDER BY a.assignmentCode ASC
        `, tsIds);
        for (const row of assignRows || []) {
            if (!assignmentsMap[row.timesheetId]) assignmentsMap[row.timesheetId] = [];
            assignmentsMap[row.timesheetId].push({ id: row.assignmentId, assignmentCode: row.assignmentCode });
        }
        for (const [timesheetId, rows] of Object.entries(assignmentsMap)) {
            assignmentCodesMap[timesheetId] = rows.map((r) => r.assignmentCode).join(", ");
        }
    }

    // The invoice each INVOICED timesheet belongs to — via the invoice_timesheets link
    // table, falling back to the legacy single invoices.timesheetId for older invoices.
    // Best-effort: a failure here must never break the Timesheets list itself.
    const invoiceMap = {};
    const invoicedIds = (timesheets || []).filter((ts) => ts.status === "INVOICED").map((ts) => ts.id);
    if (invoicedIds.length > 0) {
        const placeholders = invoicedIds.map(() => "?").join(",");
        try {
            const [linked] = await dbTenant(`
                SELECT it.timesheetId, i.id, i.invoiceNumber, i.status
                FROM \`invoice_timesheets\` it
                JOIN \`invoices\` i ON i.id = it.invoiceId
                WHERE it.timesheetId IN (${placeholders})
            `, invoicedIds);
            for (const r of linked || []) invoiceMap[r.timesheetId] = { id: r.id, invoiceNumber: r.invoiceNumber, status: r.status };
        } catch (e) { /* link table not created yet — legacy lookup below covers it */ }
        try {
            const [legacy] = await dbTenant(`
                SELECT id, invoiceNumber, status, timesheetId FROM \`invoices\`
                WHERE timesheetId IN (${placeholders})
            `, invoicedIds);
            for (const r of legacy || []) {
                if (!invoiceMap[r.timesheetId]) invoiceMap[r.timesheetId] = { id: r.id, invoiceNumber: r.invoiceNumber, status: r.status };
            }
        } catch (e) { console.error("Failed to resolve timesheet invoices", e); }
    }

    const enriched = (timesheets || []).map((ts) => {
        const a = aggMap[ts.id] || {};
        return {
            ...ts,
            customer: ts.customer_companyName ? { companyName: ts.customer_companyName } : null,
            project: ts.project_name ? { name: ts.project_name } : null,
            totalVehicles: Number(a.uniqueVehicles || 0),
            totalOperators: Number(a.uniqueOperators || 0),
            totalHours: Number(a.totalHours || 0),
            totalAmount: Number(a.totalAmount || 0),
            assignmentCodes: assignmentCodesMap[ts.id] || null,
            assignments: assignmentsMap[ts.id] || [],
            invoice: invoiceMap[ts.id] || null,
        };
    });

    if (page > 0) {
        return { data: enriched, total, page, perPage };
    }
    return enriched;
}

export async function getTimesheetById(id) {
    const [tsRows] = await dbTenant(`
        SELECT ts.*,
               c.companyName, c.address as customer_address, c.email as customer_email,
               p.name as project_name
        FROM \`timesheets\` ts
        LEFT JOIN \`customers\` c ON c.id = ts.customerId
        LEFT JOIN \`projects\` p ON p.id = ts.projectId
        WHERE ts.id = ? LIMIT 1
    `, [id]);
    const ts = tsRows?.[0];
    if (!ts) return null;

    const [assignRows] = await dbTenant(`
        SELECT a.id, a.assignmentCode
        FROM \`timesheet_assignments\` ta
        JOIN \`assignments\` a ON a.id = ta.assignmentId
        WHERE ta.timesheetId = ?
    `, [id]);
    const assignments = assignRows || [];

    const [lineRows] = await dbTenant(`
        SELECT tl.*,
               v.vehicleCode, v.regNo, v.baseRentAmount, v.capacity, v.defaultRentCycle,
               vm.name as vehicle_model,
               vt.name as vehicle_type_name,
               vb.name as vehicle_brand,
               o.name as operator_name, o.hourlyRate as operator_hourlyRate,
               mat.name as material_name,
               lab.labourType as labour_type_name,
               ab.detourTemplateId,
               dst.name as detour_template_name
        FROM \`timesheet_lines\` tl
        LEFT JOIN \`vehicles\` v ON v.id = tl.vehicleId
        LEFT JOIN \`vehicle_models\` vm ON vm.id = v.modelId
        LEFT JOIN \`vehicle_types\` vt ON vt.id = v.typeId
        LEFT JOIN \`vehicle_brands\` vb ON vb.id = v.brandId
        LEFT JOIN \`operators\` o ON o.id = tl.operatorId
        LEFT JOIN \`materials\` mat ON mat.id = tl.materialId
        LEFT JOIN \`labours\` lab ON lab.id = tl.labourTypeId
        LEFT JOIN \`assignment_blocks\` ab ON ab.id = tl.detourBlockId
        LEFT JOIN \`detour_service_templates\` dst ON dst.id = ab.detourTemplateId
        WHERE tl.timesheetId = ?
        ORDER BY tl.date ASC
    `, [id]);

    const [settingsRows] = await dbTenant(`SELECT * FROM \`company_settings\` LIMIT 1`, []);
    const companySettings = settingsRows?.[0] || null;

    // Outdated check — use isInternal flag or customerId. Several timesheets can share one
    // customer/project/period, so when this timesheet is linked to specific assignments only
    // changes to THOSE assignments make it outdated (legacy unlinked timesheets stay scope-wide).
    let isOutdated = false;
    const assignmentIds = assignments.map((a) => a.id);
    const dtlScope = assignmentIds.length ? ` AND assignmentId IN (${assignmentIds.map(() => "?").join(",")})` : "";
    const blockScope = assignmentIds.length ? ` AND ab.assignmentId IN (${assignmentIds.map(() => "?").join(",")})` : "";
    try {
        if (ts.isInternal) {
            const [dtlRows] = await dbTenant(`
                SELECT updatedAt FROM \`daily_time_logs\`
                WHERE isInternal = 1 AND date BETWEEN ? AND ? AND updatedAt > ?${dtlScope}
                ORDER BY updatedAt DESC LIMIT 1
            `, [ts.periodStart, ts.periodEnd, ts.generatedAt, ...assignmentIds]);
            const [blockRows] = await dbTenant(`
                SELECT ab.updatedAt FROM \`assignment_blocks\` ab
                JOIN \`assignments\` a ON a.id = ab.assignmentId
                WHERE a.isInternal = 1 AND ab.startDate <= ? AND ab.endDate >= ? AND ab.updatedAt > ?${blockScope}
                LIMIT 1
            `, [ts.periodEnd, ts.periodStart, ts.generatedAt, ...assignmentIds]);
            isOutdated = (dtlRows?.length ?? 0) > 0 || (blockRows?.length ?? 0) > 0;
        } else {
            const [dtlRows] = await dbTenant(`
                SELECT updatedAt FROM \`daily_time_logs\`
                WHERE customerId = ? AND (projectId = ? OR (projectId IS NULL AND ? IS NULL))
                  AND date BETWEEN ? AND ? AND updatedAt > ?${dtlScope}
                ORDER BY updatedAt DESC LIMIT 1
            `, [ts.customerId, ts.projectId || null, ts.projectId || null, ts.periodStart, ts.periodEnd, ts.generatedAt, ...assignmentIds]);
            const [blockRows] = await dbTenant(`
                SELECT ab.updatedAt FROM \`assignment_blocks\` ab
                JOIN \`assignments\` a ON a.id = ab.assignmentId
                WHERE a.customerId = ? AND (a.projectId = ? OR (a.projectId IS NULL AND ? IS NULL))
                  AND ab.startDate <= ? AND ab.endDate >= ? AND ab.updatedAt > ?${blockScope}
                LIMIT 1
            `, [ts.customerId, ts.projectId || null, ts.projectId || null, ts.periodEnd, ts.periodStart, ts.generatedAt, ...assignmentIds]);
            isOutdated = (dtlRows?.length ?? 0) > 0 || (blockRows?.length ?? 0) > 0;
        }
    } catch (_) {}

    const sanitizedLines = (lineRows || []).map((line) => ({
        ...line,
        calculatedAmount: Number(line.calculatedAmount || 0),
        vehicle: line.vehicleId ? {
            id: line.vehicleId,
            vehicleCode: line.vehicleCode,
            regNo: line.regNo,
            baseRentAmount: Number(line.baseRentAmount || 0),
            capacity: line.capacity ? Number(line.capacity) : null,
            defaultRentCycle: line.defaultRentCycle,
            model: { name: line.vehicle_model },
            vehicleType: { name: line.vehicle_type_name },
            brand: { name: line.vehicle_brand },
        } : null,
        operator: line.operatorId ? {
            id: line.operatorId,
            name: line.operator_name,
            hourlyRate: Number(line.operator_hourlyRate || 0),
        } : null,
        material: line.materialId ? { id: line.materialId, name: line.material_name } : null,
        labour: line.labourTypeId ? { id: line.labourTypeId, labourType: line.labour_type_name } : null,
        detourTemplateName: line.detour_template_name ?? null,
        vehicleTypeName: line.vehicle_type_name ?? null,
    }));

    return {
        ...ts,
        customer: ts.companyName ? { companyName: ts.companyName, address: ts.customer_address, email: ts.customer_email } : null,
        project: ts.project_name ? { name: ts.project_name } : null,
        assignments,
        lines: sanitizedLines,
        isOutdated,
        // A VEHICLE line and its paired OPERATOR line (same date + vehicleId) represent
        // the same physical hours worked that day, just split differently: VEHICLE always
        // reports it as flat regular hours (dry rent bills the same regardless of the
        // day), while OPERATOR carries the true weekday/weekend/holiday classification.
        // Count the OPERATOR line's split and skip the paired VEHICLE line, so the day
        // isn't counted twice.
        ...(() => {
            const pairedVehicleDays = new Set(
                sanitizedLines
                    .filter((l) => l.blockType === "OPERATOR" && l.vehicleId)
                    .map((l) => `${new Date(l.date).getTime()}-${l.vehicleId}-${l.assignmentBlockId ?? ""}`)
            );
            const counted = sanitizedLines.filter((l) =>
                !(l.blockType === "VEHICLE" && pairedVehicleDays.has(`${new Date(l.date).getTime()}-${l.vehicleId}-${l.assignmentBlockId ?? ""}`))
            );
            return {
                totalHours: counted.reduce((s, l) => s + Number(l.totalHours || 0), 0),
                totalRegularHours: counted.reduce((s, l) => s + Number(l.regularHours || 0), 0),
                totalOvertimeHours: counted.reduce((s, l) => s + Number(l.overtimeHours || 0), 0),
                totalHolidayHours: counted.reduce((s, l) => s + Number(l.holidayHours || 0), 0),
            };
        })(),
        totalAmount: sanitizedLines.reduce((s, l) => s + Number(l.calculatedAmount || 0), 0),
        companySettings,
    };
}
