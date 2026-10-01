import { dbTenant } from "@/app/lib/db";

export const LABOUR_MODES = ["QUANTITY", "PERSON"];

/**
 * Current global labour settings. The mode only decides how NEW labour records / blocks
 * are created and which list is shown; every calculation must branch on the row/log
 * snapshot (see isPersonLabour), never on this live value.
 */
export async function getLabourSettings(runner = dbTenant) {
    try {
        const [rows] = await runner(
            "SELECT labourMode, labourOtEnabled FROM `entity_code_settings` WHERE entityType = 'LABOUR' LIMIT 1"
        );
        const row = rows?.[0];
        return {
            labourMode: row?.labourMode === "PERSON" ? "PERSON" : "QUANTITY",
            labourOtEnabled: row ? Number(row.labourOtEnabled ?? 1) !== 0 : true,
        };
    } catch {
        // labourOtEnabled column missing (migration not applied yet) — behave as quantity mode.
        return { labourMode: "QUANTITY", labourOtEnabled: true };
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
