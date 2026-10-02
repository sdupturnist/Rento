import { startOfDay } from "date-fns";
import { dbTenant } from "@/app/lib/db";

/**
 * Utility to determine if a specific item hits the closest valid threshold for labeling
 */
export function getUrgency(daysRemaining, thresholds) {
    if (daysRemaining < 0) return "expired";
    if (daysRemaining <= 7) return "urgent";

    // Sort thresholds ascending
    const sorted = [...thresholds].sort((a, b) => a - b);
    for (const t of sorted) {
        if (daysRemaining <= t) return `due-in-${t}`;
    }
    return "upcoming";
}

/**
 * Whole days from `today` (local midnight) to `expiry`; same ceil formula as
 * RENT_CRON/jobs/expiryEmailReminders.js so the dashboard widget and the emails agree.
 */
export function daysUntilExpiry(expiry, today) {
    return Math.ceil((new Date(expiry).getTime() - new Date(today).getTime()) / (1000 * 60 * 60 * 24));
}

/**
 * Fetches and models expiry items for a specific tenant given their configured thresholds.
 * @param {*} _unused - legacy Db-client argument; ignored (raw SQL via dbTenant is used).
 * @param {Object} settings - The NotificationSettings for the tenant.
 * @returns {Promise<Array>} List of expiry items
 */
export async function getExpiryItemsForTenant(_unused, settings) {
    // Ensure thresholds are numbers
    let rawVeh = settings.vehicleExpiryThresholds;
    if (typeof rawVeh === "string") {
        try { rawVeh = JSON.parse(rawVeh); } catch {}
    }
    let rawOp = settings.operatorExpiryThresholds;
    if (typeof rawOp === "string") {
        try { rawOp = JSON.parse(rawOp); } catch {}
    }
    const vehicleThresholds = Array.isArray(rawVeh) ? rawVeh.map(Number) : [7, 14, 30];
    const operatorThresholds = Array.isArray(rawOp) ? rawOp.map(Number) : [7, 14, 30];
    const maxVehicleThreshold = vehicleThresholds.length > 0 ? Math.max(...vehicleThresholds) : 0;
    const maxOperatorThreshold = operatorThresholds.length > 0 ? Math.max(...operatorThresholds) : 0;

    const today = startOfDay(new Date());
    const items = [];

    // 1. Vehicles & vehicle documents — raw SQL joins (the Prisma-like compat proxy has no
    // `include`, which previously made `vehicle.documents` undefined so document expiries
    // never surfaced). Mirrors RENT_CRON/jobs/expiryEmailReminders.js so widget == email.
    if (maxVehicleThreshold > 0) {
        const [vehicles] = await dbTenant(
            `SELECT v.id, v.regNo, v.registrationExpiry, b.name AS brandName
             FROM \`vehicles\` v
             LEFT JOIN \`vehicle_brands\` b ON b.id = v.brandId
             WHERE v.status = 'ACTIVE'`
        );
        for (const vehicle of vehicles || []) {
            if (!vehicle.registrationExpiry) continue;
            const daysRemaining = daysUntilExpiry(vehicle.registrationExpiry, today);
            if (daysRemaining <= maxVehicleThreshold) {
                items.push({
                    id: `v-reg-${vehicle.id}`,
                    type: "Vehicle Registration",
                    entityId: vehicle.id,
                    entityName: vehicle.regNo || "Unknown Registration",
                    reference: vehicle.brandName || "Unknown Brand",
                    expiryDate: vehicle.registrationExpiry,
                    daysRemaining,
                    urgency: getUrgency(daysRemaining, vehicleThresholds),
                    link: `/vehicles/${vehicle.id}`,
                    category: "vehicle"
                });
            }
        }

        const [vehicleDocs] = await dbTenant(
            `SELECT d.id, d.name, d.expiryDate, d.vehicleId, v.regNo
             FROM \`vehicle_documents\` d
             JOIN \`vehicles\` v ON v.id = d.vehicleId
             WHERE v.status = 'ACTIVE' AND d.expiryDate IS NOT NULL`
        );
        for (const doc of vehicleDocs || []) {
            const daysRemaining = daysUntilExpiry(doc.expiryDate, today);
            if (daysRemaining <= maxVehicleThreshold) {
                items.push({
                    id: `v-doc-${doc.id}`,
                    type: "Vehicle Document",
                    entityId: doc.vehicleId,
                    entityName: doc.name || "Vehicle Document",
                    reference: doc.regNo || "Unknown Registration",
                    expiryDate: doc.expiryDate,
                    daysRemaining,
                    urgency: getUrgency(daysRemaining, vehicleThresholds),
                    link: `/vehicles/${doc.vehicleId}`,
                    category: "document"
                });
            }
        }
    }

    // 2. Operators & operator documents (same approach).
    if (maxOperatorThreshold > 0) {
        const [operators] = await dbTenant(
            `SELECT id, name, licenseNumber, licenseExpiry FROM \`operators\` WHERE status = 'ACTIVE'`
        );
        for (const operator of operators || []) {
            if (!operator.licenseExpiry) continue;
            const daysRemaining = daysUntilExpiry(operator.licenseExpiry, today);
            if (daysRemaining <= maxOperatorThreshold) {
                items.push({
                    id: `o-lic-${operator.id}`,
                    type: "Operator License",
                    entityId: operator.id,
                    entityName: operator.name || "Unknown Operator",
                    reference: operator.licenseNumber || "N/A",
                    expiryDate: operator.licenseExpiry,
                    daysRemaining,
                    urgency: getUrgency(daysRemaining, operatorThresholds),
                    link: `/operators/${operator.id}`,
                    category: "operator"
                });
            }
        }

        const [operatorDocs] = await dbTenant(
            `SELECT d.id, d.name, d.expiryDate, d.operatorId, o.name AS operatorName
             FROM \`operator_documents\` d
             JOIN \`operators\` o ON o.id = d.operatorId
             WHERE o.status = 'ACTIVE' AND d.expiryDate IS NOT NULL`
        );
        for (const doc of operatorDocs || []) {
            const daysRemaining = daysUntilExpiry(doc.expiryDate, today);
            if (daysRemaining <= maxOperatorThreshold) {
                items.push({
                    id: `o-doc-${doc.id}`,
                    type: "Operator Document",
                    entityId: doc.operatorId,
                    entityName: doc.name || "Operator Document",
                    reference: doc.operatorName || "Unknown Operator",
                    expiryDate: doc.expiryDate,
                    daysRemaining,
                    urgency: getUrgency(daysRemaining, operatorThresholds),
                    link: `/operators/${doc.operatorId}`,
                    category: "document"
                });
            }
        }
    }

    // 3. Labour documents (person-mode labourers) — raw SQL, since the compat proxy ignores `include`.
    // Same thresholds as operators. Skipped quietly if the person-mode migration hasn't run.
    if (maxOperatorThreshold > 0) {
        try {
            const [labourDocs] = await dbTenant(
                `SELECT d.id, d.name, d.expiryDate, d.labourId, l.labourType AS labourName
                 FROM \`labour_documents\` d
                 JOIN \`labours\` l ON l.id = d.labourId
                 WHERE l.status = 'ACTIVE' AND d.expiryDate IS NOT NULL`
            );
            for (const doc of labourDocs || []) {
                const daysRemaining = daysUntilExpiry(doc.expiryDate, today);
                if (daysRemaining <= maxOperatorThreshold) {
                    items.push({
                        id: `l-doc-${doc.id}`,
                        type: "Labour Document",
                        entityId: doc.labourId,
                        entityName: doc.name || "Labour Document",
                        reference: doc.labourName || "Unknown Labourer",
                        expiryDate: doc.expiryDate,
                        daysRemaining,
                        urgency: getUrgency(daysRemaining, operatorThresholds),
                        link: `/labours/${doc.labourId}`,
                        category: "document"
                    });
                }
            }
        } catch (e) {
            console.warn("Labour document expiry skipped:", e?.code || e?.message);
        }
    }

    // Sort items by urgency (days remaining) ascending (most urgent first)
    items.sort((a, b) => a.daysRemaining - b.daysRemaining);

    return items;
}
