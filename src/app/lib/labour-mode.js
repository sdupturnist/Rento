import { dbTenant } from "@/app/lib/db";

export const LABOUR_MODES = ["QUANTITY", "PERSON"];

/**
 * Current global labour settings, STRICT: a DB error is thrown to the caller instead of being
 * masked. Use this for anything billing-critical (time-log generation, timesheets, invoice
 * preview, record creation, reports) so a DB hiccup can never silently flip the mode or the
 * overtime flag. The mode only decides how NEW labour records / blocks are created and which
 * list is shown; every calculation must branch on the row/log snapshot (see isPersonLabour),
 * never on this live value.
 *
 * A missing settings row means "never configured": QUANTITY mode with overtime OFF (a person
 * mode / OT choice only exists once an admin has saved the labour settings row).
 */
export async function getLabourSettingsStrict(runner = dbTenant) {
    let rows;
    try {
        [rows] = await runner(
            "SELECT labourMode, labourOtEnabled FROM `entity_code_settings` WHERE entityType = 'LABOUR' LIMIT 1"
        );
    } catch (error) {
        // Unknown column = the person-mode migration has not been applied, so person labour
        // cannot exist yet: that is a definitive answer (quantity, no OT), not a DB hiccup.
        if (error?.code === "ER_BAD_FIELD_ERROR" || error?.errno === 1054) {
            return { labourMode: "QUANTITY", labourOtEnabled: false };
        }
        throw error;
    }
    const row = rows?.[0];
    return {
        labourMode: row?.labourMode === "PERSON" ? "PERSON" : "QUANTITY",
        labourOtEnabled: row ? Number(row.labourOtEnabled ?? 1) !== 0 : false,
    };
}

/**
 * Display-only variant: never throws. On any error it falls back to QUANTITY mode with
 * overtime OFF (never default OT on). Must NOT be used for billing or for creating records.
 */
export async function getLabourSettings(runner = dbTenant) {
    try {
        return await getLabourSettingsStrict(runner);
    } catch (error) {
        console.error("getLabourSettings: falling back to safe defaults:", error?.message || error);
        return { labourMode: "QUANTITY", labourOtEnabled: false };
    }
}

export function isPersonLabour(rowOrLog) {
    return rowOrLog?.labourMode === "PERSON";
}

/**
 * Quantity to persist on an assignment block. A PERSON-mode labour block is always exactly
 * one person; everything else keeps the quantity it was given. Decided from the labour ROW.
 */
export async function resolveBlockQuantity(tx, block) {
    if (block?.blockType === "LABOUR" && block.labourTypeId) {
        const [rows] = await tx.execute("SELECT labourMode FROM `labours` WHERE id = ? LIMIT 1", [block.labourTypeId]);
        if (rows?.[0]?.labourMode === "PERSON") return 1;
    }
    return block?.quantity ?? null;
}
