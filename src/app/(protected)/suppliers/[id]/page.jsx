"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Edit, Loader2 } from "lucide-react";
import { Badge } from "@/app/Components/ui/badge";
import { Button } from "@/app/Components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/app/Components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { OverviewPage, OverviewSection, InfoGrid, InfoField } from "@/app/Components/common/Overview";
import { ActivityLogList } from "@/app/Components/common/ActivityLogList";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { Forbidden } from "@/app/Components/common/Forbidden";
import { resolveTerms, describePayoutTerms } from "@/app/lib/owner-payout-calc";
import { api, Money, chipClass, TableShell, headClass, rowClass } from "@/app/Components/owner-payouts/shared";

const tabClass = "px-4 py-2.5 text-sm font-medium rounded-xl transition-all data-[state=active]:bg-white data-[state=active]:dark:bg-slate-800 data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-slate-200/60 data-[state=active]:dark:border-slate-700/60 hover:bg-slate-50/50 dark:hover:bg-slate-800/30";

export default function SupplierDetailPage() {
    const { id } = useParams();
    const { can, loading } = usePermissions();
    const allowed = !loading && can("Suppliers", "View");
    const { data: s, isLoading, error } = useQuery({ queryKey: ["supplier", id], queryFn: () => api(`/api/suppliers/${id}`), enabled: allowed });
    const { data: defaults } = useQuery({ queryKey: ["third-party-settings"], queryFn: () => api("/api/settings/third-party"), enabled: allowed });

    if (loading || (allowed && isLoading)) return <div className="flex items-center justify-center p-12"><Loader2 className="h-6 w-6 animate-spin text-[#fec63b]" /></div>;
    if (!allowed) return <Forbidden module="suppliers" action="view" />;
    if (error) return <p className="p-6 text-sm text-destructive">{error.message}</p>;

    const terms = describePayoutTerms(resolveTerms({ supplier: s, settings: defaults || {} }));
    return (
        <OverviewPage
            title={<div className="flex items-center gap-2.5 flex-wrap">
                <span>{s.supplierCode}</span>
                <Badge variant="outline" className={chipClass(s.status)}>{s.status === "ACTIVE" ? "Active" : "Inactive"}</Badge>
                <Badge variant="outline">{s.isVehicleOwner ? "Vehicle owner" : "Other supplier"}</Badge>
            </div>}
            description={[s.name, s.company].filter(Boolean).join(" · ")}
            actions={can("Suppliers", "Edit") && (
                <Button variant="outline" asChild>
                    <Link href={`/suppliers/${s.id}/edit`}><Edit className="mr-2 h-4 w-4" /> Edit</Link>
                </Button>
            )}>
            <Tabs defaultValue="overview" className="space-y-4">
                <div className="bg-white/50 dark:bg-slate-900/50 backdrop-blur-sm border border-slate-200/60 dark:border-slate-800/60 rounded-2xl p-2 w-fit">
                    <TabsList>
                        <TabsTrigger className={tabClass} value="overview">Overview</TabsTrigger>
                        <TabsTrigger className={tabClass} value="activity">Activity Log</TabsTrigger>
                    </TabsList>
                </div>

                <TabsContent value="overview" className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-2">
                        <OverviewSection title="Owner / Supplier Details">
                            <InfoGrid>
                                <InfoField label="Name" value={s.name} />
                                <InfoField label="Company" value={s.company || "-"} />
                                <InfoField label="TRN" value={s.trn || "-"} />
                                <InfoField label="Contact" value={s.contact || "-"} />
                                <InfoField label="Email" value={s.email || "-"} />
                                <InfoField label="Address" value={s.address || "-"} />
                            </InfoGrid>
                        </OverviewSection>

                        <OverviewSection title="Bank & Payment">
                            <InfoGrid>
                                <InfoField label="Bank" value={s.bankName || "-"} />
                                <InfoField label="Account no." value={s.bankAccount || "-"} />
                                <InfoField label="IBAN" value={s.iban || "-"} />
                                <InfoField label="Payment terms" value={s.paymentTermsDays != null ? `${s.paymentTermsDays} days` : "-"} />
                            </InfoGrid>
                        </OverviewSection>

                        <OverviewSection title="Payouts">
                            <InfoGrid>
                                <InfoField label="Payout terms" value={terms} />
                                <InfoField label="Approved" value={<Money value={s.approvedTotal} />} />
                                <InfoField label="Paid" value={<Money value={s.paidTotal} />} />
                                <InfoField label="Balance" value={<span className="font-semibold"><Money value={s.balance} /></span>} />
                            </InfoGrid>
                        </OverviewSection>

                        <OverviewSection title="Notes">
                            <div className="text-sm bg-muted/50 p-3 rounded-md min-h-[80px] whitespace-pre-wrap">{s.notes || "No notes."}</div>
                        </OverviewSection>

                        <OverviewSection title={`Linked Vehicles (${s.vehicles?.length || 0})`} className="md:col-span-2">
                            <TableShell>
                                <Table>
                                    <TableHeader className={headClass}><TableRow><TableHead>Vehicle</TableHead><TableHead>Reg No</TableHead><TableHead>Status</TableHead><TableHead>Payout override</TableHead></TableRow></TableHeader>
                                    <TableBody>
                                        {(s.vehicles || []).map((v) => (
                                            <TableRow key={v.id} className={rowClass}>
                                                <TableCell><Link href={`/vehicles/${v.id}`} className="font-mono text-xs font-semibold hover:underline">{v.vehicleCode}</Link></TableCell>
                                                <TableCell>{v.regNo || "-"}</TableCell>
                                                <TableCell>{v.status}</TableCell>
                                                <TableCell className="text-xs">{v.payoutMethod ? "Yes" : "No"}</TableCell>
                                            </TableRow>
                                        ))}
                                        {!s.vehicles?.length && <TableRow><TableCell colSpan={4} className="h-16 text-center text-muted-foreground">No vehicles linked.</TableCell></TableRow>}
                                    </TableBody>
                                </Table>
                            </TableShell>
                        </OverviewSection>
                    </div>
                </TabsContent>

                <TabsContent value="activity">
                    <OverviewSection title="Activity History" description="Recent actions and changes performed on this record.">
                        <ActivityLogList entityType="SUPPLIER" entityId={s.id} />
                    </OverviewSection>
                </TabsContent>
            </Tabs>
        </OverviewPage>
    );
}
