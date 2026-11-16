import { NextResponse } from "next/server";
import { dbTenant, withTenantTransaction } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { ensureQuoteSchema } from "@/app/lib/quote-schema";
import { computeQuoteTotals, deriveEffectiveStatus, validateQuoteInput } from "@/app/lib/quote-helpers";
import { reserveSequentialCode } from "@/app/lib/sequential-code";
import { insertQuoteItems } from "@/app/lib/quote-item-helpers";
import { publicErrorMessage } from "@/app/lib/errors";
import { escapeLike } from "@/app/lib/sql-like";
import { assignmentsByQuoteNumbers } from "@/app/lib/assignment-quote";

function withEffectiveStatus(quote) {
    return { ...quote, effectiveStatus: deriveEffectiveStatus(quote) };
}

export async function GET(request) {
    const session = await verifySession();
    const canView = session ? await verifySessionPermission(session, "Quotes", "View") : false;
    if (!session || !canView) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    try {
        await ensureQuoteSchema(request);

        const { searchParams } = new URL(request.url);
        const page = parseInt(searchParams.get("page") || "0");
        const perPage = Math.min(Math.max(parseInt(searchParams.get("perPage") || "25") || 25, 1), 100);
        const search = (searchParams.get("search") || "").trim();
        const status = (searchParams.get("status") || "").trim();
        const includeAllRevisions = searchParams.get("allRevisions") === "1";

        const joins = `
            FROM \`quotes\` q
            LEFT JOIN \`customers\` c ON q.customerId = c.id
            LEFT JOIN \`projects\` p ON q.projectId = p.id
        `;
        const selectCols = `q.*,
                   c.companyName as customer_companyName,
                   c.email as customer_email,
                   p.name as project_name`;

        const whereClauses = [];
        const whereParams = [];
        if (!includeAllRevisions) whereClauses.push("q.isCurrent = 1");
        if (status) { whereClauses.push("q.status = ?"); whereParams.push(status); }
        if (search) {
            whereClauses.push("(q.quoteNumber LIKE ? OR c.companyName LIKE ? OR p.name LIKE ?)");
            const s = `%${escapeLike(search)}%`;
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

        const [quotes] = await dbTenant(
            `SELECT ${selectCols} ${joins} ${whereStr} ORDER BY q.createdAt DESC, q.id DESC${limitStr}`,
            whereParams
        );

        // "Assignment created?" per quote (counted across all revisions of the same quote number).
        const linked = await assignmentsByQuoteNumbers(quotes.map((q) => q.quoteNumber));
        const formatted = quotes.map((q) => withEffectiveStatus({
            ...q,
            assignments: (linked.get(q.quoteNumber) || []).map((a) => ({ id: a.id, assignmentCode: a.assignmentCode, status: a.status })),
            customer: q.customer_companyName ? { companyName: q.customer_companyName, email: q.customer_email } : null,
            project: q.project_name ? { name: q.project_name } : null,
        }));

        if (page > 0) {
            return NextResponse.json({ data: formatted, total, page, perPage });
        }
        return NextResponse.json(formatted);
    } catch (error) {
        console.error("Failed to fetch quotes:", error);
        return NextResponse.json({ error: "Failed to fetch quotes" }, { status: 500 });
    }
}

export async function POST(request) {
    const session = await verifySession();
    const canAdd = session ? await verifySessionPermission(session, "Quotes", "Add") : false;
    if (!session || !canAdd) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        await ensureQuoteSchema(request);
        const body = await request.json();
        const {
            customerId, projectId, date, validUntil, reference, subject, notes, terms,
            discountType, discountValue, vatEnabled: requestedVatEnabled,
            showOperatorInPdf, groupDetourInPdf, showInDaysInPdf, showNarrationInPdf,
            items,
        } = body;

        if (!customerId) return NextResponse.json({ error: "customerId is required" }, { status: 400 });
        if (!date || isNaN(new Date(date).getTime())) return NextResponse.json({ error: "Valid quote date is required" }, { status: 400 });
        if (validUntil && isNaN(new Date(validUntil).getTime())) return NextResponse.json({ error: "Valid 'valid until' date is required" }, { status: 400 });
        if (!Array.isArray(items) || items.length === 0) return NextResponse.json({ error: "At least one line item is required" }, { status: 400 });
        const inputError = validateQuoteInput({ items, discountType: discountType || null, discountValue });
        if (inputError) return NextResponse.json({ error: inputError }, { status: 400 });

        const [companyRows] = await dbTenant("SELECT enableVat, vatPercentage, fullDayHours FROM `company_settings` LIMIT 1");
        const companySettings = companyRows?.[0] || {};

        let fullDayHours = Number(companySettings.fullDayHours || 8);
        if (projectId) {
            const [projectRows] = await dbTenant("SELECT fullDayHours FROM `projects` WHERE id = ? LIMIT 1", [projectId]);
            if (projectRows?.[0]?.fullDayHours !== null && projectRows?.[0]?.fullDayHours !== undefined) {
                fullDayHours = Number(projectRows[0].fullDayHours);
            }
        }

        const useVat = requestedVatEnabled === undefined ? !!companySettings.enableVat : Boolean(requestedVatEnabled && companySettings.enableVat);
        const defaultVatPercentage = Number(companySettings.vatPercentage || 0);

        const itemsForCompute = items.map((item) => ({
            ...item,
            vatPercentage: item.vatPercentage !== undefined && item.vatPercentage !== null ? Number(item.vatPercentage) : defaultVatPercentage,
        }));
        const computed = computeQuoteTotals({ items: itemsForCompute, discountType: discountType || null, discountValue: Number(discountValue || 0), vatEnabled: useVat });

        const [qSettingsRows] = await dbTenant("SELECT defaultShowOperatorInPdf, defaultGroupDetourInPdf, defaultShowInDaysInPdf, defaultShowNarrationInPdf FROM `quote_settings` LIMIT 1");
        const qDefaults = qSettingsRows?.[0] || {};
        const resolvedShowOperatorInPdf = showOperatorInPdf !== undefined ? !!showOperatorInPdf : !!qDefaults.defaultShowOperatorInPdf;
        const resolvedGroupDetourInPdf = groupDetourInPdf !== undefined ? !!groupDetourInPdf : !!qDefaults.defaultGroupDetourInPdf;
        const resolvedShowInDaysInPdf = showInDaysInPdf !== undefined ? !!showInDaysInPdf : !!qDefaults.defaultShowInDaysInPdf;
        const resolvedShowNarrationInPdf = showNarrationInPdf !== undefined ? !!showNarrationInPdf : (qDefaults.defaultShowNarrationInPdf === undefined ? true : !!qDefaults.defaultShowNarrationInPdf);

        const quoteId = await withTenantTransaction(async (tx) => {
            const { code: quoteNumber } = await reserveSequentialCode(tx, {
                tableName: "quote_settings",
                createSql: "INSERT INTO `quote_settings` (codePrefix, startingNumber, numberPadding, updatedAt) VALUES (?, ?, ?, NOW())",
                createParams: ["QUO", 1, 5],
                prefixField: "codePrefix", numberField: "startingNumber", paddingField: "numberPadding", separator: "-",
                entityTableName: "quotes",
                entityCodeField: "quoteNumber",
            });

            const [result] = await tx.execute(`
                INSERT INTO \`quotes\`
                (quoteNumber, revision, isCurrent, date, validUntil, status, customerId, projectId,
                 reference, subject, notes, terms, fullDayHoursSnapshot,
                 discountType, discountValue, discountAmount,
                 subtotal, vatEnabled, vatTotal, grandTotal,
                 showOperatorInPdf, groupDetourInPdf, showInDaysInPdf, showNarrationInPdf,
                 createdAt, updatedAt)
                VALUES (?, 1, 1, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
            `, [
                quoteNumber, new Date(date), validUntil ? new Date(validUntil) : null, Number(customerId), projectId || null,
                reference || null, subject || null, notes || null, terms || null, fullDayHours,
                discountType || null, Number(discountValue || 0), computed.discountAmount,
                computed.subtotal, useVat ? 1 : 0, computed.vatTotal, computed.grandTotal,
                resolvedShowOperatorInPdf ? 1 : 0, resolvedGroupDetourInPdf ? 1 : 0, resolvedShowInDaysInPdf ? 1 : 0, resolvedShowNarrationInPdf ? 1 : 0,
            ]);
            const newQuoteId = result.insertId;

            await insertQuoteItems(tx, newQuoteId, computed.items);

            return newQuoteId;
        });

        await logActivity("QUOTE", quoteId, "CREATE", `Quote created for customer #${customerId}`);
        return NextResponse.json({ success: true, quoteId });
    } catch (error) {
        console.error("Failed to create quote:", error);
        return NextResponse.json({ error: publicErrorMessage(error, "Failed to create quote") }, { status: 500 });
    }
}
