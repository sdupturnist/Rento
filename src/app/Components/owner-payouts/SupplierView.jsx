"use client";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/app/Components/ui/badge";
import { Button } from "@/app/Components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/app/Components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { resolveTerms, describePayoutTerms } from "@/app/lib/owner-payout-calc";
import { api, Money, Spinner, TableShell, headClass, rowClass, chipClass } from "./shared";

function Item({ label, children }) {
    return (
        <div className="space-y-0.5">
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="text-sm font-medium break-words">{children || <span className="text-muted-foreground">-</span>}</div>
        </div>
    );
}

// Read-only view of one owner / supplier: every field, payout terms, linked vehicles and the running balance.
export function SupplierView({ id, onClose, onEdit }) {
    const { data: s } = useQuery({ queryKey: ["supplier", id], queryFn: () => api(`/api/suppliers/${id}`), enabled: !!id });
    const { data: defaults } = useQuery({ queryKey: ["third-party-settings"], queryFn: () => api("/api/settings/third-party"), enabled: !!id });
    const terms = s ? describePayoutTerms(resolveTerms({ supplier: s, settings: defaults || {} })) : null;
    return (
        <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{s ? `${s.supplierCode} - ${s.name}` : "Owner / Supplier"}</DialogTitle>
                    <DialogDescription>{s?.company || "Contact, bank and payout details"}</DialogDescription>
                </DialogHeader>
                {!s ? <Spinner className="py-8" /> : (
                    <div className="space-y-5">
                        <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline" className={chipClass(s.status)}>{s.status === "ACTIVE" ? "Active" : "Inactive"}</Badge>
                            <Badge variant="outline">{s.isVehicleOwner ? "Vehicle owner" : "Other supplier"}</Badge>
                            <span className="sm:ml-auto flex flex-wrap gap-x-4 text-sm">
                                <span>Approved <b><Money value={s.approvedTotal} /></b></span>
                                <span>Paid <b><Money value={s.paidTotal} /></b></span>
                                <span>Balance <b><Money value={s.balance} /></b></span>
                            </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <Item label="Name">{s.name}</Item>
                            <Item label="Company">{s.company}</Item>
                            <Item label="TRN">{s.trn}</Item>
                            <Item label="Payment terms">{s.paymentTermsDays != null ? `${s.paymentTermsDays} days` : null}</Item>
                            <Item label="Contact">{s.contact}</Item>
                            <Item label="Email">{s.email}</Item>
                            <div className="sm:col-span-2"><Item label="Address">{s.address}</Item></div>
                            <Item label="Bank">{s.bankName}</Item>
                            <Item label="Account no.">{s.bankAccount}</Item>
                            <Item label="IBAN">{s.iban}</Item>
                            <div className="sm:col-span-2"><Item label="Payout terms (for this owner)">{terms}</Item></div>
                            <div className="sm:col-span-2"><Item label="Notes">{s.notes}</Item></div>
                        </div>
                        <div className="space-y-2">
                            <h4 className="text-sm font-semibold">Linked vehicles ({s.vehicles?.length || 0})</h4>
                            <TableShell>
                                <Table>
                                    <TableHeader className={headClass}><TableRow><TableHead>Vehicle</TableHead><TableHead>Reg No</TableHead><TableHead>Status</TableHead><TableHead>Payout override</TableHead></TableRow></TableHeader>
                                    <TableBody>
                                        {(s.vehicles || []).map((v) => (
                                            <TableRow key={v.id} className={rowClass}>
                                                <TableCell className="font-mono text-xs font-semibold">{v.vehicleCode}</TableCell>
                                                <TableCell>{v.regNo || "-"}</TableCell>
                                                <TableCell>{v.status}</TableCell>
                                                <TableCell className="text-xs">{v.payoutMethod ? "Yes" : "No"}</TableCell>
                                            </TableRow>
                                        ))}
                                        {!s.vehicles?.length && <TableRow><TableCell colSpan={4} className="h-16 text-center text-muted-foreground">No vehicles linked.</TableCell></TableRow>}
                                    </TableBody>
                                </Table>
                            </TableShell>
                        </div>
                    </div>
                )}
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>Close</Button>
                    {onEdit && s && <Button onClick={() => onEdit(s)}>Edit</Button>}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
