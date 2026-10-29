"use client";
import { Loader2 } from "lucide-react";
import { PageHeader } from "@/app/Components/ui/page-header";
import { SupplierForm } from "@/app/Components/owner-payouts/SupplierForm";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { Forbidden } from "@/app/Components/common/Forbidden";

export default function NewSupplierPage() {
    const { can, loading } = usePermissions();
    if (loading) return <div className="flex items-center justify-center p-12"><Loader2 className="h-6 w-6 animate-spin text-[#fec63b]" /></div>;
    if (!can("Suppliers", "Add")) return <Forbidden module="suppliers" action="add" />;
    return (
        <div className="max-w-5xl mx-auto">
            <PageHeader title="Add Owner / Supplier" description="Register an owner of third-party vehicles, or any other supplier." />
            <SupplierForm />
        </div>
    );
}
