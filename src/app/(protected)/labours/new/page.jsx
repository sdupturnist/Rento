"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/app/Components/ui/page-header";
import { LabourPersonForm } from "@/app/Components/labours/LabourPersonForm";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { Forbidden } from "@/app/Components/common/Forbidden";

export default function NewLabourPage() {
    const { can, loading } = usePermissions();
    const router = useRouter();
    const { data: settings } = useQuery({
        queryKey: ["labour-settings"],
        queryFn: () => fetch("/api/labours/settings").then((r) => r.json()),
        staleTime: 60 * 1000,
    });

    // The full-page form is Person mode only; Quantity mode keeps its dialog on the list.
    useEffect(() => {
        if (settings && settings.labourMode !== "PERSON") router.replace("/labours");
    }, [settings, router]);

    if (loading || !settings) {
        return <div className="p-8 text-center text-muted-foreground">Loading...</div>;
    }
    if (!can("Labours", "Add")) {
        return <Forbidden module="labours" action="add" />;
    }
    if (settings.labourMode !== "PERSON") return null;

    return (<div className="max-w-5xl mx-auto">
            <PageHeader title="Add New Labourer" description="Register a new labourer in the system."/>
            <LabourPersonForm />
        </div>);
}
