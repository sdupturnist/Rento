import { NextResponse } from "next/server";
import { dbTenant } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { deleteFilesByUrl } from "@/app/lib/storage";
import { expenseInputError } from "@/app/lib/field-limits";
import { attachmentUrlError } from "@/app/lib/upload-url";
import { ensureExpenseVatColumns } from "@/app/lib/expense-vat-columns";
import { loadVatContext, buildVatColumns, buildSupplierColumns, vatInputError } from "@/app/lib/expense-vat";

export async function GET(request, { params }) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canView = await verifySessionPermission(session, "Expenses", "View");
        if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        await ensureExpenseVatColumns();
        const id = parseInt((await params).id);

        const [rows] = await dbTenant(`
            SELECT e.*, 
                   et.name as expenseType_name, pt.name as expenseType_parentName,
                   v.vehicleCode as vehicle_vehicleCode,
                   o.name as operator_name, o.operatorCode as operator_operatorCode,
                   lb.labourType as labour_name, lb.labourCode as labour_labourCode,
                   p.name as project_name, p.projectCode as project_projectCode,
                   a.assignmentCode as assignment_assignmentCode
            FROM \`expenses\` e
            LEFT JOIN \`expense_types\` et ON et.id = e.expenseTypeId
            LEFT JOIN \`expense_types\` pt ON pt.id = et.parentId
            LEFT JOIN \`vehicles\` v ON v.id = e.vehicleId
            LEFT JOIN \`operators\` o ON o.id = e.operatorId
            LEFT JOIN \`labours\` lb ON lb.id = e.labourId
            LEFT JOIN \`projects\` p ON p.id = e.projectId
            LEFT JOIN \`assignments\` a ON a.id = e.assignmentId
            WHERE e.id = ? LIMIT 1
        `, [id]);

        if (!rows || rows.length === 0) return NextResponse.json({ message: "Expense not found" }, { status: 404 });

        const e = rows[0];
        const expense = {
            ...e,
            expenseType: { name: e.expenseType_name, parentName: e.expenseType_parentName },
            vehicle: e.vehicleId ? { vehicleCode: e.vehicle_vehicleCode } : null,
            operator: e.operatorId ? { name: e.operator_name, operatorCode: e.operator_operatorCode } : null,
            labour: e.labourId ? { name: e.labour_name, labourCode: e.labour_labourCode } : null,
            project: e.projectId ? { name: e.project_name, projectCode: e.project_projectCode } : null,
            assignment: e.assignmentId ? { assignmentCode: e.assignment_assignmentCode } : null
        };

        return NextResponse.json(expense);
    } catch (error) {
        console.error("Error fetching expense:", error);
        return NextResponse.json({ message: "Error fetching expense" }, { status: 500 });
    }
}

export async function PUT(request, { params }) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canEdit = await verifySessionPermission(session, "Expenses", "Edit");
        if (!canEdit) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        await ensureExpenseVatColumns();
        const id = parseInt((await params).id);
        const body = await request.json();
        const {
            expenseTypeId, date, amount, status,
            vehicleId, operatorId, labourId, projectId, assignmentId,
            description, attachmentUrl
        } = body;

        const [existingRows] = await dbTenant("SELECT status, amount, vatApplicable, vatPercentage, vatAmount FROM `expenses` WHERE id = ? LIMIT 1", [id]);
        if (!existingRows || existingRows.length === 0) return NextResponse.json({ message: "Expense not found" }, { status: 404 });
        const existingStatus = existingRows[0].status;

        // A CONFIRMED expense represents a settled/reviewed record — editing its amount, date,
        // type, or associations would silently invalidate anything already treated as final
        // (reports/exports). Require reverting to Draft (in this same call or a prior one)
        // before any other field can change.
        const otherFieldsChanged = [expenseTypeId, date, amount, vehicleId, operatorId, labourId, projectId, assignmentId, description, attachmentUrl,
            body.supplierId, body.supplierName, body.supplierTrn, body.vatApplicable, body.vatAmount]
            .some((v) => v !== undefined);
        if (existingStatus === "CONFIRMED" && otherFieldsChanged && status !== "DRAFT") {
            return NextResponse.json({ message: "Cannot edit a confirmed expense. Revert it to Draft first." }, { status: 400 });
        }

        if (amount !== undefined) {
            const parsedAmount = parseFloat(amount);
            if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
                return NextResponse.json({ message: "Amount must be a positive number" }, { status: 400 });
            }
        }
        const inputError = expenseInputError({ amount, description, attachmentUrl }) || vatInputError(body);
        if (inputError) return NextResponse.json({ message: inputError }, { status: 400 });
        const supplier = await buildSupplierColumns(body);
        if (supplier.error) return NextResponse.json({ message: supplier.error }, { status: 400 });

        const fields = [];
        const values = [];
        if (expenseTypeId !== undefined) { fields.push("expenseTypeId = ?"); values.push(parseInt(expenseTypeId)); }
        if (date !== undefined) { fields.push("date = ?"); values.push(new Date(date)); }
        if (amount !== undefined) { fields.push("amount = ?"); values.push(parseFloat(amount)); }
        if (status !== undefined) { fields.push("status = ?"); values.push(status); }
        if (vehicleId !== undefined) { fields.push("vehicleId = ?"); values.push(vehicleId ? parseInt(vehicleId) : null); }
        if (operatorId !== undefined) { fields.push("operatorId = ?"); values.push(operatorId ? parseInt(operatorId) : null); }
        if (labourId !== undefined) { fields.push("labourId = ?"); values.push(labourId ? parseInt(labourId) : null); }
        if (projectId !== undefined) { fields.push("projectId = ?"); values.push(projectId ? parseInt(projectId) : null); }
        if (assignmentId !== undefined) { fields.push("assignmentId = ?"); values.push(assignmentId ? parseInt(assignmentId) : null); }
        if (description !== undefined) { fields.push("description = ?"); values.push(description); }
        // Amount, VAT and supplier travel together: any of them changing recomputes the stored VAT and gross total.
        const touchesVat = amount !== undefined || ["vatApplicable", "vatAmount"].some((k) => body[k] !== undefined);
        if (touchesVat) {
            const vat = buildVatColumns({ amount: amount !== undefined ? parseFloat(amount) : undefined, body, existing: existingRows[0], ctx: await loadVatContext() });
            fields.push("vatApplicable = ?", "vatPercentage = ?", "vatAmount = ?", "totalAmount = ?");
            values.push(vat.vatApplicable, vat.vatPercentage, vat.vatAmount, vat.totalAmount);
        }
        for (const [k, v] of Object.entries(supplier.columns)) { fields.push(`${k} = ?`); values.push(v); }
        let oldAttachmentUrl = null;
        if (attachmentUrl !== undefined) {
            fields.push("attachmentUrl = ?"); values.push(attachmentUrl);
            const [oldRows] = await dbTenant("SELECT attachmentUrl FROM `expenses` WHERE id = ? LIMIT 1", [id]);
            oldAttachmentUrl = oldRows?.[0]?.attachmentUrl || null;
            const urlErr = attachmentUrlError(attachmentUrl, oldAttachmentUrl);
            if (urlErr) return NextResponse.json({ message: urlErr }, { status: 400 });
        }
        fields.push("updatedAt = NOW()");

        const [res] = await dbTenant(`UPDATE \`expenses\` SET ${fields.join(", ")} WHERE id = ?`, [...values, id]);
        if (res.affectedRows === 0) return NextResponse.json({ message: "Expense not found" }, { status: 404 });

        if (oldAttachmentUrl && oldAttachmentUrl !== attachmentUrl) {
            await deleteFilesByUrl([oldAttachmentUrl]);
        }

        const [rows] = await dbTenant(`
            SELECT e.*, et.name as expenseType_name, pt.name as expenseType_parentName
            FROM \`expenses\` e 
            LEFT JOIN \`expense_types\` et ON et.id = e.expenseTypeId 
            LEFT JOIN \`expense_types\` pt ON pt.id = et.parentId 
            WHERE e.id = ?
        `, [id]);
        const expense = rows[0];
        expense.expenseType = { name: expense.expenseType_name, parentName: expense.expenseType_parentName };

        if (status !== undefined && status !== existingStatus) {
            await logActivity("EXPENSES", id, "STATUS_CHANGE", `Expense ${expense.expenseCode} status changed from ${existingStatus} to ${status}`);
        } else {
            await logActivity("EXPENSES", id, "UPDATE", `Updated expense ${expense.expenseCode}`);
        }

        return NextResponse.json(expense);
    } catch (error) {
        console.error("Error updating expense:", error);
        return NextResponse.json({ message: "Error updating expense" }, { status: 500 });
    }
}

export async function DELETE(request, { params }) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canDelete = await verifySessionPermission(session, "Expenses", "Delete");
        if (!canDelete) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        const id = parseInt((await params).id);

        const [rows] = await dbTenant("SELECT expenseCode, attachmentUrl, status FROM `expenses` WHERE id = ? LIMIT 1", [id]);
        if (!rows || rows.length === 0) return NextResponse.json({ message: "Expense not found" }, { status: 404 });
        const expense = rows[0];

        if (expense.status === "CONFIRMED") {
            return NextResponse.json({ message: "Cannot delete a confirmed expense. Revert it to Draft first." }, { status: 400 });
        }

        await dbTenant("DELETE FROM `expenses` WHERE id = ?", [id]);

        if (expense.attachmentUrl) {
            await deleteFilesByUrl([expense.attachmentUrl]);
        }

        await logActivity("EXPENSES", id, "DELETE", `Deleted expense ${expense.expenseCode}`);

        return NextResponse.json({ success: true, message: "Expense deleted" });
    } catch (error) {
        console.error("Error deleting expense:", error);
        return NextResponse.json({ message: "Error deleting expense" }, { status: 500 });
    }
}
