"use client";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { PageHeader } from "@/app/Components/ui/page-header";
import { SupplierForm } from "@/app/Components/owner-payouts/SupplierForm";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { Forbidden } from "@/app/Components/common/Forbidden";
import { api } from "@/app/Components/owner-payouts/shared";

export default function EditSupplierPage() {
    const { id } = useParams();
    const { can, loading } = usePermissions();
    const allowed = !loading && can("Suppliers", "Edit");
    const { data: supplier, isLoading, error } = useQuery({
        queryKey: ["supplier", id],
        queryFn: () => api(`/api/suppliers/${id}`),
        enabled: allowed,
    });
    if (loading || (allowed && isLoading)) return <div className="flex items-center justify-center p-12"><Loader2 className="h-6 w-6 animate-spin text-[#fec63b]" /></div>;
    if (!allowed) return <Forbidden module="suppliers" action="edit" />;
    if (error) return <p className="p-6 text-sm text-destructive">{error.message}</p>;
    return (
        <div className="max-w-5xl mx-auto">
            <PageHeader title="Edit Owner / Supplier" description={`${supplier.supplierCode} - ${supplier.name}`} />
            <SupplierForm initialData={supplier} />
        </div>
    );
}
