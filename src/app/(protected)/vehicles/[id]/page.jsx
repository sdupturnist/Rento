import { dbTenant, dbQuery } from "@/app/lib/db";
import { formatLabel } from "@/app/lib/utils";
import { notFound } from "next/navigation";
import { format } from "date-fns";
import { Button } from "@/app/Components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/app/Components/ui/tabs";
import { ArrowLeft, Edit } from "lucide-react";
import Link from "next/link";
import { VehicleStatusActions } from "@/app/Components/vehicles/VehicleStatusActions";
import { ActivityLogList } from "@/app/Components/common/ActivityLogList";
import { DeleteButton } from "@/app/Components/common/DeleteButton";
import { OverviewPage, OverviewSection, InfoGrid, InfoField, FileList } from "@/app/Components/common/Overview";
import { StatusBadge } from "@/app/Components/common/StatusBadge";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { Forbidden } from "@/app/Components/common/Forbidden";
import { resolveTerms, describePayoutTerms } from "@/app/lib/owner-payout-calc";

export default async function VehicleDetailsPage(props) {
    const session = await getSession();
    const canView = session ? await verifySessionPermission(session, "Vehicles", "View") : false;
    if (!canView) {
        return <Forbidden module="vehicles" action="view" />;
    }

    const canEdit = session ? await verifySessionPermission(session, "Vehicles", "Edit") : false;
    const canDelete = session ? await verifySessionPermission(session, "Vehicles", "Delete") : false;

    const params = await props.params;
    const id = parseInt(params.id);
    if (isNaN(id))
        notFound();
    const [vRows] = await dbTenant(`
        SELECT v.*, 
               vb.name as brand_name,
               vm.name as model_name,
               vt.name as vehicleType_name,
               ra.name as registrationAuthority_name
        FROM \`vehicles\` v
        LEFT JOIN \`vehicle_brands\` vb ON vb.id = v.brandId
        LEFT JOIN \`vehicle_models\` vm ON vm.id = v.modelId
        LEFT JOIN \`vehicle_types\` vt ON vt.id = v.typeId
        LEFT JOIN \`registration_authorities\` ra ON ra.id = v.registrationAuthorityId
        WHERE v.id = ? LIMIT 1
    `, [id]);
    
    if (!vRows || vRows.length === 0) notFound();
    const v = vRows[0];

    // Owner (from Owners & Suppliers) and the payout terms that apply to this third-party vehicle. Payout rates are cost data,
    // so they are only shown to users who can view suppliers; a database without the owner-payout tables simply shows nothing.
    let owner = null;
    let payoutText = null;
    if (v.ownership === "THIRD_PARTY" && v.supplierId) {
        try {
            const [supRows] = await dbTenant("SELECT id, supplierCode, name, company, trn FROM `suppliers` WHERE id = ? LIMIT 1", [v.supplierId]);
            owner = supRows[0] || null;
            if (owner && (session ? await verifySessionPermission(session, "Suppliers", "View") : false)) {
                const [[supplier]] = await dbTenant("SELECT * FROM `suppliers` WHERE id = ? LIMIT 1", [v.supplierId]);
                const [[defaults]] = await dbTenant("SELECT * FROM `third_party_settings` ORDER BY id ASC LIMIT 1");
                payoutText = describePayoutTerms(resolveTerms({ vehicle: v, supplier: supplier || {}, settings: defaults || {} }));
            }
        } catch (error) {
            console.error("Vehicle page: owner payout details unavailable:", error?.message);
        }
    }

    const [docs] = await dbTenant(`
        SELECT vd.*, dt.name as documentTypeName
        FROM \`vehicle_documents\` vd
        LEFT JOIN \`document_types\` dt ON dt.id = vd.documentTypeId
        WHERE vd.vehicleId = ?
    `, [id]);
    const [assignmentBlocks] = await dbTenant(`
        SELECT * FROM \`assignment_blocks\`
        WHERE vehicleId = ? AND status = 'ACTIVE' AND endDate >= NOW()
        LIMIT 1
    `, [id]);

    const vehicle = {
        ...v,
        brand: v.brandId ? { id: v.brandId, name: v.brand_name } : null,
        model: v.modelId ? { id: v.modelId, name: v.model_name } : null,
        vehicleType: v.typeId ? { id: v.typeId, name: v.vehicleType_name } : null,
        registrationAuthority: v.registrationAuthorityId ? { id: v.registrationAuthorityId, name: v.registrationAuthority_name } : null,
        documents: docs || [],
        assignmentBlocks: assignmentBlocks || []
    };
    const settings = (await dbTenant("SELECT * FROM `company_settings` LIMIT 1"))[0][0];
    const currencySymbol = settings?.currencySymbol || "AED";

    const brandModel = [vehicle.brand?.name, vehicle.model?.name].filter(Boolean).join(" ");
    const vehicleDesc = [brandModel, vehicle.regNo].filter(Boolean).join(" · ") || "-";
    const hasActiveAssignment = vehicle.assignmentBlocks && vehicle.assignmentBlocks.length > 0;

    return (<OverviewPage title={<div className="flex items-start gap-3">
        <Button variant="outline" size="icon" asChild className="shrink-0 mt-0.5">
            <Link href="/vehicles">
                <ArrowLeft className="h-4 w-4" />
            </Link>
        </Button>
        <span className="min-w-0 flex-1 break-words">
            {vehicle.vehicleCode || `VEH-${vehicle.id}`}
            <span className="ml-2 inline-flex align-middle">
                <StatusBadge status={vehicle.status} />
            </span>
        </span>
    </div>} description={vehicleDesc} actions={<>
        {canEdit && <VehicleStatusActions vehicleId={vehicle.id} currentStatus={vehicle.status} hasActiveAssignment={hasActiveAssignment} />}
        {canEdit && (
            <Button variant="outline" asChild>
                <Link href={`/vehicles/${vehicle.id}/edit`}>
                    <Edit className="mr-2 h-4 w-4" /> Edit
                </Link>
            </Button>
        )}
        {canDelete && <DeleteButton apiPath={`/api/vehicles/${vehicle.id}`} queryKey="vehicles" redirectTo="/vehicles" entityLabel="Vehicle" />}
    </>}>

        <Tabs defaultValue="overview" className="space-y-4">
            <div className="bg-card border border-border rounded-xl p-2 overflow-x-auto">
                <TabsList className="flex-nowrap">
                    <TabsTrigger className="px-3 py-2 sm:px-4 sm:py-2.5 text-sm font-medium rounded-lg transition-colors duration-150 data-[state=active]:bg-card data-[state=active]:shadow-xs data-[state=active]:border data-[state=active]:border-border hover:bg-muted/50 whitespace-nowrap" value="overview">Overview</TabsTrigger>
                    <TabsTrigger className="px-3 py-2 sm:px-4 sm:py-2.5 text-sm font-medium rounded-lg transition-colors duration-150 data-[state=active]:bg-card data-[state=active]:shadow-xs data-[state=active]:border data-[state=active]:border-border hover:bg-muted/50 whitespace-nowrap" value="documents">Documents</TabsTrigger>
                    <TabsTrigger className="px-3 py-2 sm:px-4 sm:py-2.5 text-sm font-medium rounded-lg transition-colors duration-150 data-[state=active]:bg-card data-[state=active]:shadow-xs data-[state=active]:border data-[state=active]:border-border hover:bg-muted/50 whitespace-nowrap" value="activity">Activity Log</TabsTrigger>
                </TabsList>
            </div>

            {/* OVERVIEW TAB */}
            <TabsContent value="overview" className="space-y-4">
                <div className="grid gap-4 grid-cols-1 md:grid-cols-2">
                    <OverviewSection title="Vehicle Information">
                        <InfoGrid>
                            <InfoField label="Type" value={vehicle.vehicleType?.name || "-"} />
                            <InfoField label="Brand" value={vehicle.brand?.name || "-"} />
                            <InfoField label="Model" value={vehicle.model?.name || "-"} />
                            <InfoField label="Year" value={vehicle.manufacturingYear || "-"} />
                        </InfoGrid>
                    </OverviewSection>

                    <OverviewSection title="Registration Details">
                        <InfoGrid>
                            <InfoField label="Reg No" value={vehicle.regNo || "-"} />
                            <InfoField label="Authority" value={vehicle.registrationAuthority?.name || "-"} />
                            <InfoField label="Registration Date" value={vehicle.registrationDate ? format(vehicle.registrationDate, "dd/MM/yyyy") : "-"} />
                            <InfoField label="Expiry Date" value={vehicle.registrationExpiry ? format(vehicle.registrationExpiry, "dd/MM/yyyy") : "-"} />
                        </InfoGrid>
                    </OverviewSection>

                    <OverviewSection title="Rent Configuration">
                        <InfoGrid>
                            <InfoField label="Base Rent Type" value={vehicle.baseRentType} />
                            <InfoField label="Amount" value={<span className="inline-flex items-center gap-1"><CurrencySymbol symbol={currencySymbol} /> {Number(vehicle.baseRentAmount).toFixed(2)}</span>} />
                            <InfoField label="Billing Cycle" value={vehicle.defaultRentCycle} />
                        </InfoGrid>
                    </OverviewSection >

                    <OverviewSection title="Ownership">
                        <InfoGrid>
                            <InfoField label="Ownership Type" value={formatLabel(vehicle.ownership)} />
                            {vehicle.ownership === "THIRD_PARTY" && (<>
                                <InfoField label="Owner Name" value={vehicle.thirdPartyOwnerName || "-"} />
                                <InfoField label="Company" value={vehicle.thirdPartyOwnerCompany || "-"} />
                                <InfoField label="Contact" value={vehicle.thirdPartyContact || "-"} />
                                <InfoField label="Email" value={vehicle.thirdPartyEmail || "-"} />
                                <InfoField label="Agreement" value={vehicle.thirdPartyAgreementName || "-"} />
                                <InfoField label="Contract Start" value={vehicle.thirdPartyContractStart
                                    ? format(vehicle.thirdPartyContractStart, "dd/MM/yyyy")
                                    : "-"} />
                                <InfoField label="Contract End" value={vehicle.thirdPartyContractEnd
                                    ? format(vehicle.thirdPartyContractEnd, "dd/MM/yyyy")
                                    : "-"} />
                                {owner && <InfoField label="Owner Record" value={`${owner.supplierCode} - ${owner.name}${owner.trn ? ` (TRN ${owner.trn})` : ""}`} />}
                                {payoutText && <InfoField label="Payout Terms" value={payoutText} />}
                            </>)}
                        </InfoGrid>
                    </OverviewSection>

                    <OverviewSection title="Operational & Remarks" className="md:col-span-2">
                        <InfoGrid cols={2}>
                            <InfoField label="Fuel Type" value={vehicle.fuelType || "-"} />
                            <InfoField label="Capacity" value={vehicle.capacity ? Number(vehicle.capacity).toString() : "-"} />
                            <InfoField label="Country" value={vehicle.countryOfRegistration} />
                            <InfoField label="Remarks" value={<div className="text-left text-sm">{vehicle.remarks || "No remarks."}</div>} />
                        </InfoGrid>
                    </OverviewSection>
                </div >
            </ TabsContent >

            {/* DOCUMENTS TAB */}
            < TabsContent value="documents" >
                <OverviewSection title="Attached Documents">
                    <FileList files={vehicle.documents.map(d => ({ ...d, name: d.name || d.documentTypeName || d.url?.split('/').pop() || "Document" })) || []} />
                </OverviewSection>
            </TabsContent >

            {/* ACTIVITY LOG TAB */}
            < TabsContent value="activity" >
                <OverviewSection title="Activity History" description="Recent actions and changes for this vehicle.">
                    <ActivityLogList entityType="VEHICLE" entityId={vehicle.id} />
                </OverviewSection>
            </TabsContent >
        </Tabs >
    </OverviewPage >);
}
