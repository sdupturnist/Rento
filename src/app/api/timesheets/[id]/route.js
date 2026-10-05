import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { fetchTimesheetLines } from "@/app/lib/timesheet-helpers";
import { ensureTimesheetColumns } from "@/app/lib/timesheet-schema";
import { deleteFilesByUrl } from "@/app/lib/storage";
import { attachmentUrlError } from "@/app/lib/upload-url";

// Same values the timesheet screen's "View mode" selector offers.
const TIMESHEET_VIEW_MODES = ["DETAILED", "GROUP_BY_RESOURCE", "GROUP_BY_DETOUR"];

export async function GET(request, props) {
    const params = await props.params;
    const session = await verifySession();
    const canView = session ? await verifySessionPermission(session, "Timesheet", "View") : false;
    if (!session || !canView) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
        await ensureTimesheetColumns();
        const id = parseInt(params.id);
        const [tsRows] = await dbTenant(`
            SELECT t.*, 
                   c.companyName, c.address as customer_address, c.email as customer_email, c.phone as customer_phone,
                   p.name as projectName
            FROM \`timesheets\` t
            LEFT JOIN \`customers\` c ON c.id = t.customerId
            LEFT JOIN \`projects\` p ON p.id = t.projectId
            WHERE t.id = ?
        `, [id]);

        const timesheet = tsRows?.[0];
        if (!timesheet) return NextResponse.json({ error: "Timesheet not found" }, { status: 404 });

        const [assignRows] = await dbTenant(`
            SELECT a.id, a.assignmentCode
            FROM \`timesheet_assignments\` ta
            JOIN \`assignments\` a ON a.id = ta.assignmentId
            WHERE ta.timesheetId = ?
        `, [id]);
        timesheet.assignments = assignRows || [];

        timesheet.lines = await fetchTimesheetLines(id);

        let latestUpdate = null;
        if (timesheet.isInternal) {
            const [[dtlRow]] = await dbTenant(`
                SELECT MAX(updatedAt) as latestUpdate FROM \`daily_time_logs\`
                WHERE isInternal = 1 AND date >= ? AND date <= ?
            `, [timesheet.periodStart, timesheet.periodEnd]);
            const [[blockRow]] = await dbTenant(`
                SELECT MAX(ab.updatedAt) as latestUpdate
                FROM \`assignment_blocks\` ab
                JOIN \`assignments\` a ON a.id = ab.assignmentId
                WHERE a.isInternal = 1
                  AND ab.startDate <= ? AND ab.endDate >= ?
            `, [timesheet.periodEnd, timesheet.periodStart]);
            const candidates = [dtlRow?.latestUpdate, blockRow?.latestUpdate].filter(Boolean);
            latestUpdate = candidates.reduce((latest, c) => (!latest || new Date(c) > new Date(latest)) ? c : latest, null);
        } else {
            const [[dtlRow]] = await dbTenant(`
                SELECT MAX(updatedAt) as latestUpdate FROM \`daily_time_logs\`
                WHERE customerId = ? AND (projectId = ? OR (projectId IS NULL AND ? IS NULL))
                  AND date >= ? AND date <= ?
            `, [timesheet.customerId, timesheet.projectId || null, timesheet.projectId || null, timesheet.periodStart, timesheet.periodEnd]);
            const [[blockRow]] = await dbTenant(`
                SELECT MAX(ab.updatedAt) as latestUpdate
                FROM \`assignment_blocks\` ab
                JOIN \`assignments\` a ON a.id = ab.assignmentId
                WHERE a.customerId = ? AND (a.projectId = ? OR (a.projectId IS NULL AND ? IS NULL))
                  AND ab.startDate <= ? AND ab.endDate >= ?
            `, [timesheet.customerId, timesheet.projectId || null, timesheet.projectId || null, timesheet.periodEnd, timesheet.periodStart]);
            const candidates = [dtlRow?.latestUpdate, blockRow?.latestUpdate].filter(Boolean);
            latestUpdate = candidates.reduce((latest, c) => (!latest || new Date(c) > new Date(latest)) ? c : latest, null);
        }

        const isOutdated = latestUpdate && new Date(latestUpdate) > new Date(timesheet.generatedAt);

        // A VEHICLE line and its paired OPERATOR line (same date + vehicleId) represent
        // the same physical hours worked that day, just split differently: VEHICLE always
        // reports it as flat regular hours (dry rent bills the same regardless of the
        // day), while OPERATOR carries the true weekday/weekend/holiday classification.
        // Count the OPERATOR line's split and skip the paired VEHICLE line, so the day
        // isn't counted twice.
        const pairedVehicleDays = new Set(
            timesheet.lines
                .filter((l) => l.blockType === "OPERATOR" && l.vehicleId)
                .map((l) => `${new Date(l.date).getTime()}-${l.vehicleId}-${l.assignmentBlockId ?? ""}`)
        );
        let totalHours = 0, totalRegularHours = 0, totalOvertimeHours = 0, totalHolidayHours = 0;
        for (const line of timesheet.lines) {
            if (line.blockType === "VEHICLE" && pairedVehicleDays.has(`${new Date(line.date).getTime()}-${line.vehicleId}-${line.assignmentBlockId ?? ""}`)) {
                continue;
            }
            totalHours += Number(line.totalHours || 0);
            totalRegularHours += Number(line.regularHours || 0);
            totalOvertimeHours += Number(line.overtimeHours || 0);
            totalHolidayHours += Number(line.holidayHours || 0);
        }

        const [settingsRows] = await dbTenant("SELECT * FROM `timesheet_settings` LIMIT 1");
        const [companyRows] = await dbTenant("SELECT * FROM `company_settings` LIMIT 1");
        const [brandRows] = await dbTenant("SELECT * FROM `branding_settings` LIMIT 1");

        return NextResponse.json({
            ...timesheet,
            // Build nested objects for PDF generators and UI components
            customer: timesheet.companyName ? {
                companyName: timesheet.companyName,
                address: timesheet.customer_address || null,
                email: timesheet.customer_email || null,
                phone: timesheet.customer_phone || null,
            } : null,
            project: timesheet.projectName ? { name: timesheet.projectName } : null,
            totalHours,
            totalRegularHours,
            totalOvertimeHours,
            totalHolidayHours,
            isOutdated,
            allowRegenerationBeforeInvoice: !!(settingsRows?.[0]?.allowRegenerationBeforeInvoice ?? true),
            companySettings: companyRows?.[0] || {},
            branding: brandRows?.[0] || {},
        });
    } catch (error) {
        console.error("Failed to fetch timesheet details:", error);
        return NextResponse.json({ error: "Failed to fetch timesheet details" }, { status: 500 });
    }
}

export async function DELETE(request, props) {
    const params = await props.params;
    const session = await verifySession();
    const canDelete = session ? await verifySessionPermission(session, "Timesheet", "Delete") : false;
    if (!session || !canDelete) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
        const id = parseInt(params.id);
        const [rows] = await dbTenant("SELECT status, approvedAt, attachmentPath FROM `timesheets` WHERE id = ?", [id]);
        const timesheet = rows?.[0];

        if (!timesheet) return NextResponse.json({ error: "Timesheet not found" }, { status: 404 });
        if (timesheet.status === "INVOICED" || timesheet.approvedAt) {
            return NextResponse.json({ error: "Cannot delete approved or invoiced timesheet." }, { status: 403 });
        }

        const [invRows] = await dbTenant(
            `SELECT DISTINCT i.invoiceNumber FROM \`invoices\` i
             LEFT JOIN \`invoice_timesheets\` it ON it.invoiceId = i.id
             WHERE i.timesheetId = ? OR it.timesheetId = ? LIMIT 5`,
            [id, id]
        );
        if (invRows && invRows.length > 0) {
            return NextResponse.json(
                { error: `Cannot delete — this timesheet is on invoice ${invRows.map(r => r.invoiceNumber).join(", ")}. Delete the invoice first.` },
                { status: 403 }
            );
        }

        await withTenantTransaction(async (tx) => {
            await tx.execute("DELETE FROM `timesheet_lines` WHERE timesheetId = ?", [id]);
            await tx.execute("DELETE FROM `timesheets` WHERE id = ?", [id]);
        });

        if (timesheet.attachmentPath) {
            await deleteFilesByUrl([timesheet.attachmentPath]);
        }

        await logActivity("Timesheet", id, "DELETE", `Timesheet ID ${id} deleted`);

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error("Failed to delete timesheet:", error);
        return NextResponse.json({ error: "Failed to delete timesheet" }, { status: 500 });
    }
}

export async function PATCH(request, props) {
    const params = await props.params;
    const session = await verifySession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
        const id = parseInt(params.id);
        const body = await request.json();
        const { status, action, approvalNote, approvedAt, notes, viewMode, includeVehicleDetailsInPdf, includeOperatorInPdf, includeShiftTimeInPdf, includeBilledHoursInPdf, isSignedTimesheet, signatureDate, attachmentPath, attachmentName } = body;

        // permissionAction depends on `action` from the body, so the body must be parsed first —
        // but the lazy column migration below doesn't, and runs unconditionally regardless of
        // whether this request is even authorized, so it's deferred until after this check.
        let permissionAction = "Edit";
        if (action === "approve" || action === "unapprove") {
            permissionAction = "Approve";
        }
        const canPerform = await verifySessionPermission(session, "Timesheet", permissionAction);
        if (!canPerform) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        await ensureTimesheetColumns();

        const [rows] = await dbTenant("SELECT status, approvedAt, attachmentPath FROM `timesheets` WHERE id = ?", [id]);
        if (!rows?.[0]) return NextResponse.json({ error: "Timesheet not found" }, { status: 404 });
        const freshTimesheet = rows[0];

        if (freshTimesheet.status === "INVOICED") {
            return NextResponse.json({ error: "Cannot modify or unapprove an invoiced timesheet. You must delete the invoice first." }, { status: 403 });
        }
        // Approval freezes the timesheet's DATA. Choosing HOW it is displayed/printed (view mode and the
        // PDF include-options) changes no hours, rates or amounts, so it stays allowed after approval
        // (an invoiced timesheet is still fully locked above).
        const isDisplayOnlyAction = action === "update-view-mode" || action === "update-pdf-preferences";
        if (freshTimesheet.approvedAt && action !== "unapprove" && status !== "EXPORTED" && !isDisplayOnlyAction) {
            return NextResponse.json({ error: "Cannot modify approved timesheet." }, { status: 403 });
        }
        if (action === "update-view-mode" && !TIMESHEET_VIEW_MODES.includes(viewMode || "DETAILED")) {
            return NextResponse.json({ error: "Invalid view mode." }, { status: 400 });
        }

        if (action === "approve") {
            const finalAttachmentPath = attachmentPath || null;
            const attachErr = attachmentUrlError(finalAttachmentPath, freshTimesheet.attachmentPath, "Signed timesheet attachment");
            if (attachErr) return NextResponse.json({ error: attachErr }, { status: 400 });
            await dbTenant(`
                UPDATE \`timesheets\` SET
                    approvedAt = ?, approvedBy = ?, approvalNote = ?,
                    isSignedTimesheet = ?, signatureDate = ?, attachmentPath = ?, attachmentName = ?,
                    updatedAt = NOW()
                WHERE id = ?
            `, [
                approvedAt ? new Date(approvedAt) : new Date(), Number(session.userId), approvalNote || null,
                isSignedTimesheet ? 1 : 0, signatureDate ? new Date(signatureDate) : null, finalAttachmentPath, attachmentName || null,
                id,
            ]);
            if (freshTimesheet.attachmentPath && freshTimesheet.attachmentPath !== finalAttachmentPath) {
                await deleteFilesByUrl([freshTimesheet.attachmentPath]);
            }
            await logActivity("Timesheet", id, "APPROVE", `Timesheet approved by user ${session.userId}. Note: ${approvalNote || "None"}`);
        } else if (action === "unapprove") {
            await dbTenant(`
                UPDATE \`timesheets\` SET
                    approvedAt = NULL, approvedBy = NULL, approvalNote = NULL,
                    isSignedTimesheet = 0, signatureDate = NULL, attachmentPath = NULL, attachmentName = NULL,
                    updatedAt = NOW()
                WHERE id = ?
            `, [id]);
            // The customer-signed scan is evidence: it is detached from the timesheet but the file is
            // KEPT on storage (never deleted by an unapprove) and its location is written to the audit
            // log so it can still be recovered. Re-approving with a new scan does not touch it.
            const keptScan = freshTimesheet.attachmentPath
                ? ` Signed scan detached but retained on storage: ${freshTimesheet.attachmentPath}`
                : "";
            await logActivity("Timesheet", id, "UNAPPROVE", `Timesheet approval removed by user ${session.userId}.${keptScan}`);
        } else if (action === "update-view-mode") {
            await dbTenant("UPDATE `timesheets` SET viewMode = ?, updatedAt = NOW() WHERE id = ?", [viewMode || "DETAILED", id]);
            await logActivity("Timesheet", id, "UPDATE", `Timesheet viewMode updated to ${viewMode}`);
        } else if (action === "update-pdf-preferences") {
            await dbTenant(
                "UPDATE `timesheets` SET includeVehicleDetailsInPdf = ?, includeOperatorInPdf = ?, includeShiftTimeInPdf = ?, includeBilledHoursInPdf = ?, updatedAt = NOW() WHERE id = ?",
                [includeVehicleDetailsInPdf ? 1 : 0, includeOperatorInPdf ? 1 : 0, includeShiftTimeInPdf ? 1 : 0, includeBilledHoursInPdf ? 1 : 0, id]
            );
            await logActivity("Timesheet", id, "UPDATE", "Timesheet PDF preferences updated");
        } else if (action === "update-notes") {
            await dbTenant("UPDATE `timesheets` SET notes = ?, updatedAt = NOW() WHERE id = ?", [notes || null, id]);
            await logActivity("Timesheet", id, "UPDATE", "Timesheet notes updated");
        } else if (status) {
            // INVOICED is only ever set by the invoicing flow (src/app/api/invoices/route.js),
            // after it has verified approvedAt is set and an invoice row actually exists —
            // never through this generic status field, or a plain Edit permission could force
            // a timesheet into INVOICED (and thus permanently locked) with no invoice created.
            if (status !== "DRAFT" && status !== "EXPORTED") {
                return NextResponse.json({ error: `Cannot set status to '${status}' directly.` }, { status: 400 });
            }
            await dbTenant("UPDATE `timesheets` SET status = ?, updatedAt = NOW() WHERE id = ?", [status, id]);
            await logActivity("Timesheet", id, "UPDATE", `Timesheet status updated to ${status}`);
        } else {
            return NextResponse.json({ error: "Status or action required" }, { status: 400 });
        }

        const [finalRows] = await dbTenant("SELECT * FROM `timesheets` WHERE id = ?", [id]);
        return NextResponse.json(finalRows[0]);
    } catch (error) {
        console.error("Failed to update timesheet:", error);
        return NextResponse.json({ error: "Failed to update" }, { status: 500 });
    }
}
