import { dbTenant } from "@/app/lib/db";

/**
 * Fetch quote_items enriched with resource display names and the parent detour
 * row's own description (as detourGroupName, consumed by quote-display.js's
 * groupDetour transform) — the quote_items analogue of invoice-helpers.js's
 * fetchInvoiceItems.
 */
export async function fetchQuoteItems(quoteId) {
    const [items] = await dbTenant(`
        SELECT qi.*,
               v.vehicleCode, v.regNo as vehicleRegNo,
               vm.name as vehicleModelName, vb.name as vehicleBrandName,
               o.name as operatorName,
               mat.name as materialName,
               lab.labourType as labourTypeName,
               dst.name as detourTemplateName,
               parent.description as detourGroupName
        FROM \`quote_items\` qi
        LEFT JOIN \`vehicles\` v ON v.id = qi.vehicleId
        LEFT JOIN \`vehicle_models\` vm ON vm.id = qi.vehicleModelId
        LEFT JOIN \`vehicle_brands\` vb ON vb.id = vm.brandId
        LEFT JOIN \`operators\` o ON o.id = qi.operatorId
        LEFT JOIN \`materials\` mat ON mat.id = qi.materialId
        LEFT JOIN \`labours\` lab ON lab.id = qi.labourTypeId
        LEFT JOIN \`detour_service_templates\` dst ON dst.id = qi.detourTemplateId
        LEFT JOIN \`quote_items\` parent ON parent.id = qi.parentItemId
        WHERE qi.quoteId = ?
        ORDER BY qi.sortOrder ASC, qi.id ASC
    `, [quoteId]);
    return items || [];
}

/**
 * Two-pass insert so quote_items.parentItemId (detour-group children -> their
 * DETOUR header row) can be set even though the parent's real id doesn't exist
 * until after it's inserted. Client-supplied `tempId`/`parentTempId` (arbitrary
 * per-request ordinals, e.g. array index) are the correlation key; falls back to
 * array index when a line doesn't set tempId. First pass inserts every row with
 * parentItemId NULL, second pass fills it in — order-independent, unlike trying
 * to insert parents before children. Shared by POST /api/quotes and
 * PUT /api/quotes/[id] (both insert a fresh item set inside a transaction).
 */
export async function insertQuoteItems(tx, quoteId, computedItems) {
    const idByTempKey = {};
    let sortOrder = 0;
    for (const item of computedItems) {
        const tempKey = item.tempId !== undefined && item.tempId !== null ? item.tempId : sortOrder;
        const [result] = await tx.execute(`
            INSERT INTO \`quote_items\`
            (quoteId, sortOrder, resourceType, vehicleId, vehicleModelId, operatorId, materialId, labourTypeId, detourTemplateId,
             description, narration, unit, quantity, unitPrice, withOperator, operatorRate, operatorAmount,
             discountType, discountValue, discountAmount, lineNet, vatPercentage, vatAmount, lineTotal)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            quoteId, sortOrder, item.resourceType,
            item.vehicleId || null, item.vehicleModelId || null, item.operatorId || null, item.materialId || null, item.labourTypeId || null, item.detourTemplateId || null,
            item.description || "", item.narration || null, item.unit === "HOUR" ? "HOUR" : "DAY",
            Number(item.quantity || 0), Number(item.unitPrice || 0),
            item.withOperator ? 1 : 0, Number(item.operatorRate || 0), Number(item.operatorAmount || 0),
            item.discountType || null, Number(item.discountValue || 0), Number(item.lineDiscountAmount || 0),
            Number(item.lineNet || 0), Number(item.vatPercentage || 0), Number(item.vatAmount || 0), Number(item.lineTotal || 0),
        ]);
        idByTempKey[tempKey] = result.insertId;
        sortOrder += 1;
    }

    sortOrder = 0;
    for (const item of computedItems) {
        const tempKey = item.tempId !== undefined && item.tempId !== null ? item.tempId : sortOrder;
        if (item.parentTempId !== undefined && item.parentTempId !== null) {
            const childId = idByTempKey[tempKey];
            const parentId = idByTempKey[item.parentTempId];
            if (childId && parentId) {
                await tx.execute("UPDATE `quote_items` SET parentItemId = ? WHERE id = ?", [parentId, childId]);
            }
        }
        sortOrder += 1;
    }
}
