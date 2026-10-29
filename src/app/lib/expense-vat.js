// Shared by the expense and maintenance routes: company VAT switch, VAT columns and the supplier snapshot.
import { dbTenant } from "@/app/lib/db";
import { resolveVat, cleanTrn } from "@/app/lib/vat-calc";

// VAT can only be recorded while the company has VAT switched on (Settings > Company > Tax / VAT).
export async function loadVatContext() {
    const [rows] = await dbTenant("SELECT enableVat, vatPercentage FROM `company_settings` ORDER BY id ASC LIMIT 1");
    const row = rows?.[0];
    return { enabled: !!row?.enableVat, rate: Number(row?.vatPercentage ?? 5) };
}

// New VAT columns for a write. The VAT RATE always comes from the company settings (Settings > Company > Tax / VAT), never
// from the request: a new record or a record where VAT is being switched on gets the current company rate, and a record that
// already carries VAT keeps the rate it was recorded with. `existing` is the stored row (PUT) so a partial update keeps what
// it did not send. With company VAT off, VAT input is ignored and stored VAT is kept (an old row never silently loses it).
export function buildVatColumns({ amount, body, existing = null, ctx }) {
    const net = amount !== undefined ? amount : existing?.amount ?? 0;
    if (!ctx.enabled) {
        return resolveVat({ amount: net, vatApplicable: !!existing?.vatApplicable, vatPercentage: existing?.vatPercentage ?? 0, vatAmount: existing?.vatAmount ?? 0 });
    }
    const vatApplicable = body.vatApplicable !== undefined ? !!body.vatApplicable : !!existing?.vatApplicable;
    const rate = existing?.vatApplicable ? Number(existing.vatPercentage) : ctx.rate;
    // A hand-typed VAT amount (the supplier's bill rounds differently) is honoured; otherwise VAT follows the amount.
    const vatAmount = body.vatAmount !== undefined ? body.vatAmount : (body.vatApplicable !== undefined || amount !== undefined) ? undefined : existing?.vatAmount;
    return resolveVat({ amount: net, vatApplicable, vatPercentage: rate, vatAmount });
}

export function vatInputError(body) {
    if (body.vatAmount !== undefined && body.vatAmount !== null && body.vatAmount !== "" && !(Number(body.vatAmount) >= 0)) return "VAT amount cannot be negative";
    if (body.supplierName && [...String(body.supplierName)].length > 191) return "Supplier name must be at most 191 characters";
    return null;
}

// Supplier link plus the name/TRN snapshot. The snapshot (not the live supplier) is what the VAT return reads, so editing or
// deleting a supplier later cannot change a filed period. A one-off supplier is just a typed name and TRN with no link.
// Returns { error } or { columns } (only the keys the body actually sent).
export async function buildSupplierColumns(body) {
    const sent = ["supplierId", "supplierName", "supplierTrn"].some((k) => body[k] !== undefined);
    if (!sent) return { columns: {} };
    const supplierId = body.supplierId ? Number(body.supplierId) : null;
    let supplier = null;
    if (supplierId) {
        const [rows] = Number.isInteger(supplierId) && supplierId > 0
            ? await dbTenant("SELECT name, company, trn FROM `suppliers` WHERE id = ?", [supplierId])
            : [[]];
        supplier = rows[0];
        if (!supplier) return { error: "Selected supplier was not found." };
    }
    const typedName = String(body.supplierName ?? "").trim();
    const trn = body.supplierTrn !== undefined ? cleanTrn(body.supplierTrn) : supplier ? cleanTrn(supplier.trn) : null;
    return {
        columns: {
            supplierId,
            supplierName: typedName || (supplier ? supplier.company || supplier.name : null),
            supplierTrn: trn,
        },
    };
}
