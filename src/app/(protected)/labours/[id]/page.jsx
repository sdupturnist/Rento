import { dbTenant } from "@/app/lib/db";
import { notFound } from "next/navigation";
import { format } from "date-fns";
import { Button } from "@/app/Components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/app/Components/ui/tabs";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { ActivityLogList } from "@/app/Components/common/ActivityLogList";
import { DeleteButton } from "@/app/Components/common/DeleteButton";
import { LabourEditButton } from "@/app/Components/labours/LabourEditButton";
import { LabourStatusActions } from "@/app/Components/labours/LabourStatusActions";
import { Edit } from "lucide-react";
import { OverviewPage, OverviewSection, InfoGrid, InfoField, FileList } from "@/app/Components/common/Overview";
import { StatusBadge } from "@/app/Components/common/StatusBadge";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { Forbidden } from "@/app/Components/common/Forbidden";

const TAB_CLASS = "px-4 py-2.5 text-sm font-medium rounded-lg transition-colors duration-150 data-[state=active]:bg-card data-[state=active]:shadow-xs data-[state=active]:border data-[state=active]:border-border hover:bg-muted/50";

export default async function LabourDetailsPage(props) {
    const session = await getSession();
    const canView = session ? await verifySessionPermission(session, "Labours", "View") : false;
    if (!canView) {
        return <Forbidden module="labours" action="view" />;
    }

    const canEdit = session ? await verifySessionPermission(session, "Labours", "Edit") : false;
    const canDelete = session ? await verifySessionPermission(session, "Labours", "Delete") : false;

    const params = await props.params;
    const id = parseInt(params.id);
    if (isNaN(id)) notFound();

    const [rows] = await dbTenant(
        `SELECT l.*, n.name as nationality_name FROM \`labours\` l
         LEFT JOIN \`nationalities\` n ON n.id = l.nationalityId WHERE l.id = ? LIMIT 1`, [id]);
    if (!rows || rows.length === 0) notFound();

    const labour = JSON.parse(JSON.stringify(rows[0]));
    const settings = (await dbTenant("SELECT * FROM `company_settings` LIMIT 1"))[0][0];
    const currencySymbol = settings?.currencySymbol || "AED";

    // The record's own stored mode decides how it is shown — not the live global setting.
    if (labour.labourMode === "PERSON") {
        const [docs] = await dbTenant(
            `SELECT ld.*, dt.name as documentTypeName FROM \`labour_documents\` ld
             LEFT JOIN \`labour_document_types\` dt ON dt.id = ld.documentTypeId WHERE ld.labourId = ?`, [id]);
        const phone = labour.phoneNumber
            ? `${labour.phoneCountryCode ? (labour.phoneCountryCode.startsWith("+") ? "" : "+") + labour.phoneCountryCode + " " : ""}${labour.phoneNumber}`
            : "-";
        return (
            <OverviewPage
                title={
                    <div className="flex items-start gap-3">
                        <Button variant="outline" size="icon" asChild className="shrink-0 mt-0.5">
                            <Link href="/labours"><ArrowLeft className="h-4 w-4" /></Link>
                        </Button>
                        <span className="min-w-0 flex-1 break-words">
                            {labour.labourType}
                            <span className="ml-2 inline-flex align-middle"><StatusBadge status={labour.status} /></span>
                        </span>
                    </div>
                }
                description={labour.labourCode || `LAB-${labour.id}`}
                actions={<>
                    {canEdit && <LabourStatusActions labourId={labour.id} currentStatus={labour.status} />}
                    {canEdit && (
                        <Button variant="outline" asChild>
                            <Link href={`/labours/${labour.id}/edit`}><Edit className="mr-2 h-4 w-4" /> Edit</Link>
                        </Button>
                    )}
                    {canDelete && <DeleteButton apiPath={`/api/labours/${labour.id}`} queryKey="labours" redirectTo="/labours" entityLabel="Labourer" />}
                </>}
            >
                <Tabs defaultValue="overview" className="space-y-4">
                    <div className="bg-card border border-border rounded-xl p-2 overflow-x-auto">
                        <TabsList className="flex-nowrap">
                            <TabsTrigger className={TAB_CLASS} value="overview">Overview</TabsTrigger>
                            <TabsTrigger className={TAB_CLASS} value="documents">Documents</TabsTrigger>
                            <TabsTrigger className={TAB_CLASS} value="activity">Activity Log</TabsTrigger>
                        </TabsList>
                    </div>

                    <TabsContent value="overview" className="space-y-4">
                        <div className="grid gap-4 grid-cols-1 md:grid-cols-2">
                            <OverviewSection title="Labourer Information">
                                <InfoGrid>
                                    <InfoField label="Full Name" value={labour.labourType} />
                                    <InfoField label="Nationality" value={labour.nationality_name || "-"} />
                                    <InfoField label="Phone" value={phone} />
                                    <InfoField label="Email" value={labour.email || "-"} />
                                </InfoGrid>
                            </OverviewSection>

                            <OverviewSection title="Financial & Settings">
                                <InfoGrid>
                                    <InfoField label="Base Rate Type" value={labour.baseRateType} />
                                    <InfoField label="Hourly Rate" value={
                                        <span className="inline-flex items-center gap-1">
                                            <CurrencySymbol symbol={currencySymbol} /> {Number(labour.hourlyRate).toFixed(2)}
                                        </span>
                                    } />
                                </InfoGrid>
                            </OverviewSection>

                            <OverviewSection title="Employment Details">
                                <InfoGrid>
                                    <InfoField label="Joined" value={labour.createdAt ? format(new Date(labour.createdAt), "dd/MM/yyyy") : "-"} />
                                    <InfoField label="Last Updated" value={labour.updatedAt ? format(new Date(labour.updatedAt), "dd/MM/yyyy") : "-"} />
                                </InfoGrid>
                            </OverviewSection>

                            <OverviewSection title="Contact Information">
                                <div>
                                    <span className="text-sm text-muted-foreground block mb-1">Address</span>
                                    <div className="text-sm bg-muted/50 p-2 rounded-md min-h-[60px]">
                                        {labour.address || "No address provided."}
                                    </div>
                                </div>
                            </OverviewSection>
                        </div>
                    </TabsContent>

                    <TabsContent value="documents">
                        <OverviewSection title="Attached Documents">
                            <FileList files={(docs || []).map(d => ({ ...d, name: d.name || d.documentTypeName || d.url?.split("/").pop() || "Document" }))} />
                        </OverviewSection>
                    </TabsContent>

                    <TabsContent value="activity">
                        <OverviewSection title="Activity History" description="Recent actions and changes performed on this labourer.">
                            <ActivityLogList entityType="LABOUR" entityId={labour.id} />
                        </OverviewSection>
                    </TabsContent>
                </Tabs>
            </OverviewPage>
        );
    }

    return (
        <OverviewPage
            title={
                <div className="flex items-start gap-3">
                    <Button variant="outline" size="icon" asChild className="shrink-0 mt-0.5">
                        <Link href="/labours"><ArrowLeft className="h-4 w-4" /></Link>
                    </Button>
                    <span className="min-w-0 flex-1 break-words">
                        {labour.labourType}
                        <span className="ml-2 inline-flex align-middle">
                            <StatusBadge status={labour.status} />
                        </span>
                    </span>
                </div>
            }
            description={labour.labourCode || `LAB-${labour.id}`}
            actions={<>
                {canEdit && <LabourEditButton labour={labour} currencySymbol={currencySymbol} />}
                {canDelete && <DeleteButton apiPath={`/api/labours/${labour.id}`} queryKey="labours" redirectTo="/labours" entityLabel="Labour" />}
            </>}
        >
            <Tabs defaultValue="overview" className="space-y-4">
                <div className="bg-card border border-border rounded-xl p-2 w-fit">
                    <TabsList>
                        <TabsTrigger className={TAB_CLASS} value="overview">Overview</TabsTrigger>
                        <TabsTrigger className={TAB_CLASS} value="activity">Activity Log</TabsTrigger>
                    </TabsList>
                </div>

                <TabsContent value="overview" className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-2">
                        <OverviewSection title="Labour Type Information">
                            <InfoGrid>
                                <InfoField label="Code" value={labour.labourCode || "-"} />
                                <InfoField label="Labour Type" value={labour.labourType} />
                                <InfoField label="Total Quantity" value={labour.totalQuantity?.toString() ?? "-"} />
                            </InfoGrid>
                        </OverviewSection>

                        <OverviewSection title="Financial Details">
                            <InfoGrid>
                                <InfoField label="Cost Per Day" value={
                                    <span className="inline-flex items-center gap-1">
                                        <CurrencySymbol symbol={currencySymbol} /> {Number(labour.costPerDay).toFixed(2)}
                                    </span>
                                } />
                                <InfoField label="Created" value={labour.createdAt ? format(new Date(labour.createdAt), "dd/MM/yyyy") : "-"} />
                                <InfoField label="Last Updated" value={labour.updatedAt ? format(new Date(labour.updatedAt), "dd/MM/yyyy") : "-"} />
                            </InfoGrid>
                        </OverviewSection>

                        {labour.remarks && (
                            <OverviewSection title="Remarks">
                                <div className="text-sm bg-muted/50 p-2 rounded-md min-h-[60px]">
                                    {labour.remarks}
                                </div>
                            </OverviewSection>
                        )}
                    </div>
                </TabsContent>

                <TabsContent value="activity">
                    <OverviewSection title="Activity History" description="Recent actions and changes performed on this labour type.">
                        <ActivityLogList entityType="LABOUR" entityId={labour.id} />
                    </OverviewSection>
                </TabsContent>
            </Tabs>
        </OverviewPage>
    );
}
