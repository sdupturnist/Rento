import Link from "next/link";
import { Plus } from "lucide-react";
import { dbTenant } from "@/app/lib/db";
import { verifySession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { getLabourSettings } from "@/app/lib/labour-mode";
import { Button } from "@/app/Components/ui/button";
import { PageHeader } from "@/app/Components/ui/page-header";
import { LabourList } from "@/app/Components/labours/LabourList";
import { LabourPersonList } from "@/app/Components/labours/LabourPersonList";
import { ImportExportButtons } from "@/app/Components/common/ImportExportButtons";

export default async function LaboursPage() {
    const session = await verifySession();
    const canView = await verifySessionPermission(session, "Labours", "View");

    if (!canView) {
        return <div className="p-8 text-center text-muted-foreground">You do not have permission to view labours.</div>;
    }
    const canAdd = await verifySessionPermission(session, "Labours", "Add");

    const settings = (await dbTenant("SELECT * FROM `company_settings` LIMIT 1"))[0][0];
    const currencySymbol = settings?.currencySymbol || "AED";
    const { labourMode } = await getLabourSettings();

    if (labourMode === "PERSON") {
        return (
            <div className="space-y-8">
                <PageHeader title="Labours" description="Manage your labourers (Person mode: hourly, with OT and documents).">
                    <ImportExportButtons entity="labour-persons" module="Labours" createAction="Add" label="Labourers" />
                    {canAdd && (
                        <Button asChild>
                            <Link href="/labours/new"><Plus className="mr-2 h-4 w-4" /> Add Labourer</Link>
                        </Button>
                    )}
                </PageHeader>
                <LabourPersonList currencySymbol={currencySymbol} />
            </div>
        );
    }

    return (
        <div className="space-y-8">
            <PageHeader title="Labours" description="Manage quantity-based labour types for operational deployment (Quantity mode)." />
            <LabourList currencySymbol={currencySymbol} />
        </div>
    );
}
