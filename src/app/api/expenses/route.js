import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { generateExpenseCode } from "@/app/lib/expense-utils";
import { logActivity } from "@/app/lib/logger";
import { expenseInputError } from "@/app/lib/field-limits";
import { parsePaging } from "@/app/lib/paging";
import { attachmentUrlError } from "@/app/lib/upload-url";
import { ensureExpenseVatColumns } from "@/app/lib/expense-vat-columns";
import { loadVatContext, buildVatColumns, buildSupplierColumns, vatInputError } from "@/app/lib/expense-vat";

export async function GET(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        const canView = await verifySessionPermission(session, "Expenses", "View");
        if (!canView) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        await ensureExpenseVatColumns();
        const { searchParams } = new URL(request.url);
        const { page, perPage } = parsePaging(searchParams, { defaultPerPage: 50 });
        const vehicleId = searchParams.get("vehicleId");
        const expenseTypeId = searchParams.get("expenseTypeId");
        const status = searchParams.get("status");
        const projectId = searchParams.get("projectId");
        const dateFrom = searchParams.get("dateFrom");
        const dateTo = searchParams.get("dateTo");

        const offset = (page - 1) * perPage;

        let query = `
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
        `;
        const params = [];
        const whereClauses = [];

        if (vehicleId) { whereClauses.push("e.vehicleId = ?"); params.push(parseInt(vehicleId)); }
        if (expenseTypeId) { whereClauses.push("e.expenseTypeId = ?"); params.push(parseInt(expenseTypeId)); }
        if (status) { whereClauses.push("e.status = ?"); params.push(status); }
        if (projectId) { whereClauses.push("e.projectId = ?"); params.push(parseInt(projectId)); }
        if (dateFrom) { whereClauses.push("e.date >= ?"); params.push(`${dateFrom.substring(0, 10)} 00:00:00`); }
        if (dateTo) { whereClauses.push("e.date <= ?"); params.push(`${dateTo.substring(0, 10)} 23:59:59.999`); }

        if (whereClauses.length > 0) {
            query += " WHERE " + whereClauses.join(" AND ");
        }

        query += ` ORDER BY e.date DESC, e.id DESC LIMIT ${Number(perPage)} OFFSET ${Number(offset)}`;

        const [expenses] = await dbTenant(query, params);

        let countQuery = "SELECT COUNT(*) as total FROM \`expenses\` e";
        if (whereClauses.length > 0) {
            countQuery += " WHERE " + whereClauses.join(" AND ");
        }
        const [[{ total }]] = await dbTenant(countQuery, params);

        const formattedExpenses = (expenses || []).map(e => ({
            ...e,
            expenseType: { name: e.expenseType_name, parentName: e.expenseType_parentName },
            vehicle: e.vehicleId ? { vehicleCode: e.vehicle_vehicleCode } : null,
            operator: e.operatorId ? { name: e.operator_name, operatorCode: e.operator_operatorCode } : null,
            labour: e.labourId ? { name: e.labour_name, labourCode: e.labour_labourCode } : null,
            project: e.projectId ? { name: e.project_name, projectCode: e.project_projectCode } : null,
            assignment: e.assignmentId ? { assignmentCode: e.assignment_assignmentCode } : null
        }));

        return NextResponse.json({
            expenses: formattedExpenses,
            total,
            page,
            perPage,
            totalPages: Math.ceil(total / perPage),
        });
    } catch (error) {
        console.error("Error fetching expenses:", error);
        return NextResponse.json({ message: "Error fetching expenses" }, { status: 500 });
    }
}

export async function POST(request) {
    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        // "Add" is the seeded action the roles UI grants (and the UI gates on); "Create" is the
        // legacy name this route used to check, which no role could ever hold.
        const canCreate = await verifySessionPermission(session, "Expenses", "Add")
            || await verifySessionPermission(session, "Expenses", "Create");
        if (!canCreate) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

        await ensureExpenseVatColumns();
        const body = await request.json();
        const {
            expenseTypeId, date, amount, status,
            vehicleId, operatorId, labourId, projectId, assignmentId,
            description, attachmentUrl
        } = body;

        if (!expenseTypeId || !date || amount === undefined || amount === null) {
            return NextResponse.json({ message: "Type, Date, and Amount are required" }, { status: 400 });
        }
        const parsedAmount = parseFloat(amount);
        if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
            return NextResponse.json({ message: "Amount must be a positive number" }, { status: 400 });
        }
        const inputError = expenseInputError({ amount: parsedAmount, description, attachmentUrl }) || vatInputError(body);
        if (inputError) return NextResponse.json({ message: inputError }, { status: 400 });
        const supplier = await buildSupplierColumns(body);
        if (supplier.error) return NextResponse.json({ message: supplier.error }, { status: 400 });
        const vat = buildVatColumns({ amount: parsedAmount, body, ctx: await loadVatContext() });
        const urlErr = attachmentUrlError(attachmentUrl);
        if (urlErr) return NextResponse.json({ message: urlErr }, { status: 400 });

        let createdExpense;
        await withTenantTransaction(async (tx) => {
            const expenseCode = await generateExpenseCode(tx);
            // labourId is only written when supplied, so databases that haven't run the
            // person-mode migration yet keep working for ordinary expenses.
            const labourCol = labourId ? ", labourId" : "";
            const labourPh = labourId ? ", ?" : "";
            const [res] = await tx.execute(`
                INSERT INTO \`expenses\` (
                    expenseCode, expenseTypeId, date, amount, status, 
                    vehicleId, operatorId, projectId, assignmentId, 
                    description, attachmentUrl${labourCol},
                    supplierId, supplierName, supplierTrn, vatApplicable, vatPercentage, vatAmount, totalAmount, createdAt, updatedAt
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${labourPh}, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
            `, [
                expenseCode, parseInt(expenseTypeId), new Date(date), parsedAmount, status || "DRAFT",
                vehicleId ? parseInt(vehicleId) : null,
                operatorId ? parseInt(operatorId) : null,
                projectId ? parseInt(projectId) : null,
                assignmentId ? parseInt(assignmentId) : null,
                description || null,
                attachmentUrl || null,
                ...(labourId ? [parseInt(labourId)] : []),
                supplier.columns.supplierId ?? null, supplier.columns.supplierName ?? null, supplier.columns.supplierTrn ?? null,
                vat.vatApplicable, vat.vatPercentage, vat.vatAmount, vat.totalAmount
            ]);
            
            const [rows] = await tx.execute(`
                SELECT e.*, et.name as expenseType_name, pt.name as expenseType_parentName
                FROM \`expenses\` e 
                LEFT JOIN \`expense_types\` et ON et.id = e.expenseTypeId 
                LEFT JOIN \`expense_types\` pt ON pt.id = et.parentId 
                WHERE e.id = ?
            `, [res.insertId]);
            createdExpense = rows[0];
            createdExpense.expenseType = { name: createdExpense.expenseType_name, parentName: createdExpense.expenseType_parentName };
        });

        await logActivity("EXPENSES", createdExpense.id, "CREATE", `Created expense ${createdExpense.expenseCode} with amount ${amount}`);

        return NextResponse.json(createdExpense, { status: 201 });
    } catch (error) {
        console.error("Error creating expense:", error);
        return NextResponse.json({ message: "Error creating expense" }, { status: 500 });
    }
}
