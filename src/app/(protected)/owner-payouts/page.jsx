"use client";
import { PageHeader } from "@/app/Components/ui/page-header";
import { OwnerPayouts } from "@/app/Components/owner-payouts/OwnerPayouts";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { Forbidden } from "@/app/Components/common/Forbidden";

export default function OwnerPayoutsPage() {
    const { loading, can } = usePermissions();
    if (loading) return null;
    if (!can("Owner Payouts", "View")) return <Forbidden module="owner payouts" action="view" />;
    return (
        <div className="space-y-8">
            <PageHeader title="Owner Payouts" description="What you owe the owners of third-party vehicles: statements calculated from daily time logs, approval, and payouts." />
            <OwnerPayouts />
        </div>
    );
}
