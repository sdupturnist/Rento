import { ensureVehiclePayoutColumns } from "@/app/lib/vehicle-payout-columns";
import { dbTenant } from "@/app/lib/db";
import { MaintenanceForm } from "@/app/Components/maintenance/MaintenanceForm";
import { PageHeader } from "@/app/Components/ui/page-header";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { Forbidden } from "@/app/Components/common/Forbidden";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export default async function AddMaintenancePage({ searchParams }) {
    const session = await getSession();
    const canAdd = session ? await verifySessionPermission(session, "Maintenance", "Add") : false;
    if (!canAdd) {
        return <Forbidden module="maintenance" action="add" />;
    }

    const resolvedSearchParams = (await searchParams) || {};
    const prefillVehicleId = parseInt(resolvedSearchParams.vehicleId) || null;
    const prefillMaintenanceTypeId = parseInt(resolvedSearchParams.maintenanceTypeId) || null;

    // Fetch active vehicles with vehicle type
    await ensureVehiclePayoutColumns();
    const [vehicleRows] = await dbTenant(`
        SELECT v.id, v.vehicleCode, v.regNo, v.ownership, v.supplierId, vt.name as vehicleTypeName
        FROM \`vehicles\` v
        LEFT JOIN \`vehicle_types\` vt ON vt.id = v.typeId
        WHERE v.status IN ('ACTIVE', 'UNDER_MAINTENANCE')
        ORDER BY v.vehicleCode ASC
    `);
    const vehicles = (vehicleRows || []).map(v => ({
        ...v,
        vehicleType: { name: v.vehicleTypeName || "Unknown" },
    }));

    // Fetch active maintenance types
    const [maintenanceTypeRows] = await dbTenant(
        "SELECT * FROM `maintenance_types` WHERE isActive = ? ORDER BY name ASC",
        [true]
    );
    const maintenanceTypes = maintenanceTypeRows || [];

    const prefillVehicle = prefillVehicleId ? vehicles.find(v => v.id === prefillVehicleId) : null;
    const description = prefillVehicle
        ? `Pre-filled from a routine maintenance reminder for ${prefillVehicle.vehicleCode}.`
        : "Create a new maintenance record for a vehicle.";

    return (<div className="max-w-5xl mx-auto space-y-8">
            <PageHeader title="Schedule Maintenance" description={description}/>
            <MaintenanceForm vehicles={vehicles} maintenanceTypes={maintenanceTypes} prefill={{ vehicleId: prefillVehicleId, maintenanceTypeId: prefillMaintenanceTypeId }}/>
        </div>);
}
