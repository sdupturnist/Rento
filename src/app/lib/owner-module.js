import { dbTenant } from "@/app/lib/db";

// Master switch for Owners & Suppliers, Owner Payouts and the owner picker on third-party vehicles
// (Settings > Third-Party Owners). Stored on the single third_party_settings row; OFF by default, which keeps HIGHWAY behaving as it did
// before: plain owner text fields on a third-party vehicle and no owner / payout menus.
let ensurePromise = null;
export function ensureOwnerModuleColumn() {
    if (!ensurePromise) {
        ensurePromise = (async () => {
            const [rows] = await dbTenant(
                "SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'third_party_settings' AND COLUMN_NAME = 'ownersEnabled' LIMIT 1"
            );
            if (!rows.length) await dbTenant("ALTER TABLE `third_party_settings` ADD COLUMN `ownersEnabled` TINYINT(1) NOT NULL DEFAULT 0");
        })().catch((err) => {
            ensurePromise = null;
            console.error("[owner-module] lazy column ensure failed:", err?.message || err);
        });
    }
    return ensurePromise;
}

// A missing table / column / row (feature never set up) or a database error all read as "off".
export async function isOwnerModuleEnabled() {
    try {
        await ensureOwnerModuleColumn();
        const [rows] = await dbTenant("SELECT ownersEnabled FROM `third_party_settings` ORDER BY id ASC LIMIT 1");
        return !!rows?.[0]?.ownersEnabled;
    } catch {
        return false;
    }
}
