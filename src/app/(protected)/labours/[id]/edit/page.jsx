import { dbTenant } from "@/app/lib/db";
import { PageHeader } from "@/app/Components/ui/page-header";
import { LabourPersonForm } from "@/app/Components/labours/LabourPersonForm";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { Forbidden } from "@/app/Components/common/Forbidden";

export default async function EditLabourPage(props) {
    const session = await getSession();
    const canEdit = session ? await verifySessionPermission(session, "Labours", "Edit") : false;
    if (!canEdit) {
        return <Forbidden module="labours" action="edit" />;
    }

    const params = await props.params;
    const id = parseInt(params.id);
    if (isNaN(id)) notFound();

    const [rows] = await dbTenant("SELECT * FROM `labours` WHERE id = ? LIMIT 1", [id]);
    if (!rows || rows.length === 0) notFound();
    const labour = rows[0];
    // Quantity-mode records are edited in the dialog on the detail/list page.
    if (labour.labourMode !== "PERSON") redirect(`/labours/${id}`);

    const [docs] = await dbTenant("SELECT * FROM `labour_documents` WHERE labourId = ?", [id]);
    const initialData = JSON.parse(JSON.stringify({
        ...labour,
        name: labour.labourType,
        hourlyRate: labour.hourlyRate != null ? Number(labour.hourlyRate) : 0,
        documents: docs || [],
    }));

    return (<div className="max-w-5xl mx-auto">
            <PageHeader title="Edit Labourer" description={`${labour.labourCode} · ${labour.labourType}`}/>
            <LabourPersonForm initialData={initialData}/>
        </div>);
}
