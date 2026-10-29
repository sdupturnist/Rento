"use client";
import { PageHeader } from "@/app/Components/ui/page-header";
import { SupplierList } from "@/app/Components/owner-payouts/SupplierList";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { Forbidden } from "@/app/Components/common/Forbidden";

export default function SuppliersPage() {
    const { loading, can } = usePermissions();
    if (loading) return null;
    if (!can("Suppliers", "View")) return <Forbidden module="suppliers" action="view" />;
    return (
        <div className="space-y-8">
            <PageHeader title="Owners & Suppliers" description="Owners of third-party vehicles and other suppliers: contact and bank details, TRN, payout terms and balance." />
            <SupplierList />
        </div>
    );
}
