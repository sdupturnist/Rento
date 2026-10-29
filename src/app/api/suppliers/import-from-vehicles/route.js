import { NextResponse } from "next/server";
import { withTenantTransaction } from "@/app/lib/db";
import { logActivity } from "@/app/lib/logger";
import { guardPayouts, generateOwnerCode } from "@/app/lib/owner-payouts";
import { ensureVehiclePayoutColumns } from "@/app/lib/vehicle-payout-columns";

// One-off helper for existing data: turns the free-text owner fields on THIRD_PARTY vehicles into supplier
// records (grouped by name + company + email, case-insensitive) and links the vehicles. Idempotent: only vehicles
// without a supplierId are touched. The original free-text columns are left as they are.
export async function POST() {
    try {
        const g = await guardPayouts("Suppliers", "Add");
        if (g.error) return g.error;
        await ensureVehiclePayoutColumns();

        let createdCount = 0, linkedCount = 0;
        await withTenantTransaction(async (tx) => {
            const [vehicles] = await tx.execute(
                `SELECT id, thirdPartyOwnerName AS name, thirdPartyOwnerCompany AS company, thirdPartyContact AS contact, thirdPartyEmail AS email
                 FROM \`vehicles\` WHERE ownership = 'THIRD_PARTY' AND supplierId IS NULL
                   AND (COALESCE(thirdPartyOwnerName, '') <> '' OR COALESCE(thirdPartyOwnerCompany, '') <> '') FOR UPDATE`,
                []
            );
            const groups = new Map();
            for (const v of vehicles) {
                const key = [v.name, v.company, v.email].map((x) => String(x || "").trim().toLowerCase()).join("|");
                if (!groups.has(key)) groups.set(key, { sample: v, ids: [] });
                groups.get(key).ids.push(v.id);
            }
            for (const { sample, ids } of groups.values()) {
                const name = String(sample.name || sample.company).trim();
                const [existing] = await tx.execute(
                    "SELECT id FROM `suppliers` WHERE LOWER(name) = LOWER(?) AND LOWER(COALESCE(company, '')) = LOWER(?) LIMIT 1",
                    [name, String(sample.company || "").trim()]
                );
                let supplierId = existing[0]?.id;
                if (!supplierId) {
                    const code = await generateOwnerCode(tx, "SUPPLIER");
                    const [res] = await tx.execute(
                        `INSERT INTO \`suppliers\` (supplierCode, name, company, contact, email, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, NOW(3), NOW(3))`,
                        [code, name, sample.company || null, sample.contact || null, sample.email || null]
                    );
                    supplierId = res.insertId;
                    createdCount += 1;
                }
                await tx.execute(
                    `UPDATE \`vehicles\` SET supplierId = ? WHERE id IN (${ids.map(() => "?").join(",")})`,
                    [supplierId, ...ids]
                );
                linkedCount += ids.length;
            }
        });
        await logActivity("SUPPLIER", 0, "IMPORT", `Imported ${createdCount} owner(s) from vehicles, linked ${linkedCount} vehicle(s)`);
        return NextResponse.json({ created: createdCount, linkedVehicles: linkedCount });
    } catch (error) {
        console.error("Error importing owners from vehicles:", error);
        return NextResponse.json({ message: "Error importing owners from vehicles" }, { status: 500 });
    }
}
