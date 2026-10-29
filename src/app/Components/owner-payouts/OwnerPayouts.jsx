"use client";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Badge } from "@/app/Components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/app/Components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/app/Components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { FormattedDatePicker } from "@/app/Components/ui/formatted-date-picker";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { api, Field, SelectField, Money, fmt, day, ts, toYmd, today, monthStart, MODE_LABELS, METHOD_LABELS, TableShell, headClass, rowClass, chipClass, Spinner, ConfirmDialog, ReasonDialog } from "./shared";

const MODE_OPTIONS = Object.entries(MODE_LABELS).map(([value, label]) => ({ value, label }));
const StatusBadge = ({ status }) => <Badge variant="outline" className={chipClass(status)}>{status.charAt(0) + status.slice(1).toLowerCase()}</Badge>;
const EmptyRow = ({ cols, loading, text }) => (
    <TableRow><TableCell colSpan={cols} className="h-24 text-center">{loading ? <Spinner /> : text}</TableCell></TableRow>
);

function useSuppliers() {
    return useQuery({ queryKey: ["suppliers", "active"], queryFn: () => api("/api/suppliers?active=1&owners=1") });
}
const ownerOptions = (list, withBalance) => (list || []).map((s) => ({ value: String(s.id), label: `${s.supplierCode} - ${s.name}${withBalance ? ` (balance ${fmt(s.balance)})` : ""}` }));

function StatementDialog({ open, onClose, onCreated }) {
    const { data: sup } = useSuppliers();
    const [supplierId, setSupplierId] = useState("");
    const [periodStart, setStart] = useState(monthStart());
    const [periodEnd, setEnd] = useState(today());
    const [preview, setPreview] = useState(null);
    const [busy, setBusy] = useState(false);
    const body = { supplierId: Number(supplierId), periodStart, periodEnd };

    const run = async (isPreview) => {
        setBusy(true);
        try {
            const r = await api("/api/owner-statements", { method: "POST", body: { ...body, preview: isPreview } });
            if (isPreview) setPreview(r); else { toast.success(`Statement ${r.statementCode} created`); onCreated(); onClose(); setPreview(null); }
        } catch (e) { toast.error(e.message); } finally { setBusy(false); }
    };
    return (
        <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>New owner statement</DialogTitle>
                    <DialogDescription>Calculates what is owed to the owner for the period from the vehicles' daily time logs.</DialogDescription>
                </DialogHeader>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <Field label="Owner">
                        <SelectField value={supplierId} onChange={(v) => { setSupplierId(v); setPreview(null); }} options={ownerOptions(sup?.suppliers)} placeholder="Select owner" />
                    </Field>
                    <Field label="From"><FormattedDatePicker value={periodStart} onChange={(d) => { if (d) { setStart(toYmd(d)); setPreview(null); } }} maxDate={periodEnd} /></Field>
                    <Field label="To"><FormattedDatePicker value={periodEnd} onChange={(d) => { if (d) { setEnd(toYmd(d)); setPreview(null); } }} minDate={periodStart} /></Field>
                </div>
                <Button variant="outline" disabled={!supplierId || busy} onClick={() => run(true)}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Preview amounts</Button>
                {preview && (
                    <div className="space-y-2">
                        {preview.overlap && <p className="text-sm text-destructive">This period overlaps statement {preview.overlap.statementCode}. Cancel it or change the period.</p>}
                        <TableShell>
                            <Table>
                                <TableHeader className={headClass}><TableRow><TableHead>Vehicle</TableHead><TableHead>Method</TableHead><TableHead className="text-right">Days</TableHead><TableHead className="text-right">Hours</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
                                <TableBody>
                                    {preview.lines.map((l) => (
                                        <TableRow key={l.vehicleId} className={rowClass}>
                                            <TableCell>{l.vehicleLabel}{l.note && <div className="text-xs text-amber-600">{l.note}</div>}</TableCell>
                                            <TableCell className="text-xs">{METHOD_LABELS[l.method]} <span className="text-muted-foreground">({l.termsSource === "settings" ? "company default" : l.termsSource})</span></TableCell>
                                            <TableCell className="text-right">{l.days}</TableCell>
                                            <TableCell className="text-right">{fmt(l.hours)}</TableCell>
                                            <TableCell className="text-right"><Money value={l.amount} /></TableCell>
                                        </TableRow>
                                    ))}
                                    {!preview.lines.length && <EmptyRow cols={5} text="No third-party vehicles are linked to this owner." />}
                                    <TableRow className="hover:bg-transparent"><TableCell colSpan={4} className="text-right font-semibold">Total</TableCell><TableCell className="text-right font-semibold"><Money value={preview.total} /></TableCell></TableRow>
                                </TableBody>
                            </Table>
                        </TableShell>
                    </div>
                )}
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>Close</Button>
                    <Button disabled={!supplierId || busy || !preview?.lines?.length || !!preview?.overlap} onClick={() => run(false)}>
                        {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Create draft statement
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

function StatementView({ id, onClose, onChanged }) {
    const { can } = usePermissions();
    const [confirm, setConfirm] = useState(null); // "approve" | "cancel" | "delete"
    const { data, refetch } = useQuery({ queryKey: ["owner-statement", id], queryFn: () => api(`/api/owner-statements/${id}`), enabled: !!id });
    const act = async (action) => {
        try { await api(`/api/owner-statements/${id}`, { method: "PATCH", body: { action } }); toast.success(action === "approve" ? "Statement approved" : action === "cancel" ? "Statement cancelled" : "Statement recalculated"); refetch(); onChanged(); } catch (e) { toast.error(e.message); }
    };
    const del = async () => {
        try { await api(`/api/owner-statements/${id}`, { method: "DELETE" }); toast.success("Draft statement deleted"); onChanged(); onClose(); } catch (e) { toast.error(e.message); }
    };
    const confirmCopy = {
        approve: { title: "Approve statement?", description: "Approving freezes the amounts and the payout terms used. Payouts can then be recorded against it.", label: "Approve", run: () => act("approve") },
        cancel: { title: "Cancel statement?", description: "The statement will be cancelled and its period freed. This is only possible while nothing has been paid against it.", label: "Cancel Statement", run: () => act("cancel") },
        delete: { title: "Delete draft statement?", description: "This will permanently delete the draft statement.", label: "Delete Permanently", run: del },
    }[confirm];
    return (
        <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{data ? `${data.statementCode} - ${data.supplierName}` : "Statement"}</DialogTitle>
                    <DialogDescription>{data ? `${day(data.periodStart)} to ${day(data.periodEnd)}` : "Loading..."}</DialogDescription>
                </DialogHeader>
                {!data ? <Spinner className="py-8" /> : (
                    <div className="space-y-3">
                        <div className="flex flex-wrap items-center gap-3 text-sm">
                            <StatusBadge status={data.status} />
                            <span className="sm:ml-auto flex flex-wrap gap-x-4">
                                <span>Total <b><Money value={data.totalAmount} /></b></span>
                                <span>Paid <b><Money value={data.paidAmount} /></b></span>
                                <span>Balance <b><Money value={data.status === "APPROVED" ? data.balance : 0} /></b></span>
                            </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                            <div><div className="text-xs text-muted-foreground">Owner</div><div className="font-medium">{data.supplierCode} - {data.supplierName}</div></div>
                            <div><div className="text-xs text-muted-foreground">Company</div><div className="font-medium">{data.supplierCompany || "-"}</div></div>
                            <div><div className="text-xs text-muted-foreground">TRN</div><div className="font-medium">{data.supplierTrn || "-"}</div></div>
                            <div><div className="text-xs text-muted-foreground">Created</div><div className="font-medium">{ts(data.createdAt)}</div></div>
                            {data.approvedAt && <div><div className="text-xs text-muted-foreground">Approved</div><div className="font-medium">{ts(data.approvedAt)}</div></div>}
                            {data.notes && <div className="col-span-2 sm:col-span-4"><div className="text-xs text-muted-foreground">Notes</div><div className="font-medium whitespace-pre-wrap">{data.notes}</div></div>}
                        </div>
                        <TableShell>
                            <Table>
                                <TableHeader className={headClass}><TableRow><TableHead>Vehicle</TableHead><TableHead>Terms{data.status === "DRAFT" ? "" : " (frozen)"}</TableHead><TableHead className="text-right">Days</TableHead><TableHead className="text-right">Hours</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
                                <TableBody>
                                    {data.lines.map((l) => (
                                        <TableRow key={l.id} className={rowClass}>
                                            <TableCell>{l.vehicleLabel}{l.note && <div className="text-xs text-amber-600">{l.note}</div>}</TableCell>
                                            <TableCell className="text-xs">
                                                {METHOD_LABELS[l.method]}{" "}
                                                {l.method === "FIXED_RATE" && `@ ${fmt(l.rate)} ${l.rateType === "HOURLY" ? "/hr" : "/day"}`}
                                                {l.method === "PERCENT_OF_BILLED" && `@ ${fmt(l.percentage)}% of ${fmt(l.baseAmount)}`}
                                                {l.method === "FIXED_MONTHLY" && `@ ${fmt(l.monthlyAmount)} /month x ${fmt(l.baseAmount)}`}
                                            </TableCell>
                                            <TableCell className="text-right">{l.days}</TableCell>
                                            <TableCell className="text-right">{fmt(l.hours)}</TableCell>
                                            <TableCell className="text-right"><Money value={l.amount} /></TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </TableShell>
                        {data.payouts.length > 0 && (
                            <p className="text-sm"><b>Payouts:</b> {data.payouts.map((p) => `${p.payoutCode} (${fmt(p.amount)}${p.status === "REVERSED" ? ", reversed" : ""})`).join(", ")}</p>
                        )}
                    </div>
                )}
                <DialogFooter className="gap-2 sm:justify-between">
                    <div className="flex flex-wrap gap-2">
                        {data?.status === "DRAFT" && can("Owner Payouts", "Edit") && <Button variant="outline" onClick={() => act("recalculate")}>Recalculate</Button>}
                        {data?.status === "DRAFT" && can("Owner Payouts", "Delete") && <Button variant="outline" onClick={() => setConfirm("delete")}>Delete draft</Button>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {data && data.status !== "CANCELLED" && can("Owner Payouts", "Edit") && <Button variant="outline" onClick={() => setConfirm("cancel")}>Cancel statement</Button>}
                        {data?.status === "DRAFT" && can("Owner Payouts", "Edit") && <Button onClick={() => setConfirm("approve")}>Approve</Button>}
                    </div>
                </DialogFooter>
                <ConfirmDialog
                    open={!!confirm}
                    onOpenChange={(o) => !o && setConfirm(null)}
                    title={confirmCopy?.title}
                    description={confirmCopy?.description}
                    confirmLabel={confirmCopy?.label}
                    onConfirm={() => { const c = confirmCopy; setConfirm(null); c?.run(); }}
                />
            </DialogContent>
        </Dialog>
    );
}

function PayoutDialog({ open, onClose, onCreated }) {
    const { data: sup } = useSuppliers();
    const [supplierId, setSupplierId] = useState("");
    const [payoutDate, setDate] = useState(today());
    const [paymentMode, setMode] = useState("BANK_TRANSFER");
    const [reference, setRef] = useState("");
    const [notes, setNotes] = useState("");
    const [alloc, setAlloc] = useState({}); // statementId -> amount string
    const [busy, setBusy] = useState(false);
    const { data: stm } = useQuery({
        queryKey: ["owner-statements", "outstanding", supplierId],
        queryFn: () => api(`/api/owner-statements?supplierId=${supplierId}&outstanding=1`),
        enabled: !!supplierId,
    });
    const total = useMemo(() => Object.values(alloc).reduce((s, v) => s + (Number(v) || 0), 0), [alloc]);
    const allocations = Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([id, v]) => ({ statementId: Number(id), amount: Number(v) }));

    const save = async () => {
        setBusy(true);
        try {
            const r = await api("/api/owner-payouts", { method: "POST", body: { supplierId: Number(supplierId), payoutDate, amount: Math.round(total * 100) / 100, paymentMode, reference, notes, allocations } });
            toast.success(`Payout ${r.payoutCode} recorded`);
            setAlloc({}); onCreated(); onClose();
        } catch (e) { toast.error(e.message); } finally { setBusy(false); }
    };
    return (
        <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Record owner payout</DialogTitle>
                    <DialogDescription>Allocate the payment against the owner's approved statements.</DialogDescription>
                </DialogHeader>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Field label="Owner">
                        <SelectField value={supplierId} onChange={(v) => { setSupplierId(v); setAlloc({}); }} options={ownerOptions(sup?.suppliers, true)} placeholder="Select owner" />
                    </Field>
                    <Field label="Date"><FormattedDatePicker value={payoutDate} onChange={(d) => d && setDate(toYmd(d))} /></Field>
                    <Field label="Mode"><SelectField value={paymentMode} onChange={setMode} options={MODE_OPTIONS} /></Field>
                    <Field label="Reference / cheque no."><Input value={reference} onChange={(e) => setRef(e.target.value)} /></Field>
                </div>
                {supplierId && (
                    <TableShell>
                        <Table>
                            <TableHeader className={headClass}><TableRow><TableHead>Statement</TableHead><TableHead>Period</TableHead><TableHead className="text-right">Outstanding</TableHead><TableHead className="w-44 text-right">Pay now</TableHead></TableRow></TableHeader>
                            <TableBody>
                                {(stm?.statements || []).map((s) => (
                                    <TableRow key={s.id} className={rowClass}>
                                        <TableCell><span className="font-mono font-semibold text-xs">{s.statementCode}</span></TableCell>
                                        <TableCell className="text-xs">{day(s.periodStart)} to {day(s.periodEnd)}</TableCell>
                                        <TableCell className="text-right"><Money value={s.balance} /></TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex gap-1 justify-end">
                                                <Input className="h-8 w-28 text-right" type="number" min="0" step="0.01" max={s.balance} value={alloc[s.id] ?? ""} onChange={(e) => setAlloc((a) => ({ ...a, [s.id]: e.target.value }))} />
                                                <Button size="sm" variant="outline" onClick={() => setAlloc((a) => ({ ...a, [s.id]: String(s.balance) }))}>Full</Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))}
                                {stm && !stm.statements.length && <EmptyRow cols={4} text="No approved statements with an outstanding balance." />}
                            </TableBody>
                        </Table>
                    </TableShell>
                )}
                <div className="text-right text-sm">Payout total: <b><Money value={total} /></b></div>
                <Field label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>Close</Button>
                    <Button disabled={busy || total <= 0} onClick={save}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Record payout</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

function PayoutView({ id, onClose }) {
    const { data } = useQuery({ queryKey: ["owner-payout", id], queryFn: () => api(`/api/owner-payouts/${id}`), enabled: !!id });
    const Item = ({ label, children }) => (
        <div><div className="text-xs text-muted-foreground">{label}</div><div className="text-sm font-medium break-words">{children || "-"}</div></div>
    );
    return (
        <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
            <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{data ? `${data.payoutCode} - ${data.supplierName}` : "Payout"}</DialogTitle>
                    <DialogDescription>{data ? `${day(data.payoutDate)} - ${MODE_LABELS[data.paymentMode]}` : "Loading..."}</DialogDescription>
                </DialogHeader>
                {!data ? <Spinner className="py-8" /> : (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-center gap-3 text-sm">
                            <StatusBadge status={data.status} />
                            <span className="sm:ml-auto">Amount <b><Money value={data.amount} /></b></span>
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <Item label="Owner">{data.supplierCode} - {data.supplierName}</Item>
                            <Item label="Reference / cheque no.">{data.reference}</Item>
                            <Item label="Recorded">{ts(data.createdAt)}</Item>
                            {data.status === "REVERSED" && <Item label="Reversed">{ts(data.reversedAt)}</Item>}
                            {data.status === "REVERSED" && <div className="col-span-2"><Item label="Reversal reason">{data.reversalReason}</Item></div>}
                            <div className="col-span-2"><Item label="Notes">{data.notes}</Item></div>
                        </div>
                        <TableShell>
                            <Table>
                                <TableHeader className={headClass}><TableRow><TableHead>Allocated to statement</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
                                <TableBody>
                                    {(data.allocations || []).map((a) => (
                                        <TableRow key={a.statementId} className={rowClass}>
                                            <TableCell className="font-mono text-xs font-semibold">{a.statementCode}</TableCell>
                                            <TableCell className="text-right"><Money value={a.amount} /></TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </TableShell>
                    </div>
                )}
                <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button></DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

export function OwnerPayouts() {
    const { can } = usePermissions();
    const qc = useQueryClient();
    const [stmtOpen, setStmtOpen] = useState(false);
    const [payOpen, setPayOpen] = useState(false);
    const [viewId, setViewId] = useState(null);
    const [payoutViewId, setPayoutViewId] = useState(null);
    const [toReverse, setToReverse] = useState(null);
    const [reason, setReason] = useState("");
    const [reversing, setReversing] = useState(false);
    const statements = useQuery({ queryKey: ["owner-statements"], queryFn: () => api("/api/owner-statements") });
    const payouts = useQuery({ queryKey: ["owner-payouts"], queryFn: () => api("/api/owner-payouts") });
    const refresh = () => { ["owner-statements", "owner-payouts", "suppliers"].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); };

    const reverse = async () => {
        setReversing(true);
        try { await api(`/api/owner-payouts/${toReverse.id}/reverse`, { method: "POST", body: { reason } }); toast.success("Payout reversed"); setToReverse(null); setReason(""); refresh(); }
        catch (e) { toast.error(e.message); } finally { setReversing(false); }
    };

    return (
        <Tabs defaultValue="statements">
            <div className="flex flex-col md:flex-row gap-3 md:items-center">
                <TabsList><TabsTrigger value="statements">Statements</TabsTrigger><TabsTrigger value="payouts">Payouts</TabsTrigger></TabsList>
                <div className="md:ml-auto flex flex-wrap gap-2">
                    {can("Owner Payouts", "Add") && <Button variant="outline" onClick={() => setStmtOpen(true)}><Plus className="mr-2 h-4 w-4" />New Statement</Button>}
                    {can("Owner Payouts", "Add") && <Button onClick={() => setPayOpen(true)}><Plus className="mr-2 h-4 w-4" />Record Payout</Button>}
                </div>
            </div>

            <TabsContent value="statements" className="mt-4">
                <TableShell>
                    <Table>
                        <TableHeader className={headClass}><TableRow className="hover:bg-transparent border-slate-200/60 dark:border-slate-800/60"><TableHead>Statement</TableHead><TableHead>Owner</TableHead><TableHead>Period</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Paid</TableHead><TableHead className="text-right">Balance</TableHead></TableRow></TableHeader>
                        <TableBody>
                            {(statements.data?.statements || []).map((s) => (
                                <TableRow key={s.id} className={`${rowClass} cursor-pointer`} onClick={() => setViewId(s.id)}>
                                    <TableCell><span className="font-mono font-semibold text-xs text-slate-800 dark:text-slate-200">{s.statementCode}</span></TableCell>
                                    <TableCell>{s.supplierName}</TableCell>
                                    <TableCell className="text-xs">{day(s.periodStart)} - {day(s.periodEnd)}</TableCell>
                                    <TableCell><StatusBadge status={s.status} /></TableCell>
                                    <TableCell className="text-right"><Money value={s.totalAmount} /></TableCell>
                                    <TableCell className="text-right"><Money value={s.paidAmount} /></TableCell>
                                    <TableCell className="text-right font-semibold">{s.status === "APPROVED" ? <Money value={s.balance} /> : "-"}</TableCell>
                                </TableRow>
                            ))}
                            {!statements.data?.statements?.length && <EmptyRow cols={7} loading={statements.isLoading} text={statements.error?.message || "No statements yet."} />}
                        </TableBody>
                    </Table>
                </TableShell>
            </TabsContent>

            <TabsContent value="payouts" className="mt-4">
                <TableShell>
                    <Table>
                        <TableHeader className={headClass}><TableRow className="hover:bg-transparent border-slate-200/60 dark:border-slate-800/60"><TableHead>Payout</TableHead><TableHead>Owner</TableHead><TableHead>Date</TableHead><TableHead>Mode</TableHead><TableHead>Reference</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Amount</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
                        <TableBody>
                            {(payouts.data?.payouts || []).map((p) => (
                                <TableRow key={p.id} className={`${rowClass} cursor-pointer`} onClick={() => setPayoutViewId(p.id)}>
                                    <TableCell><span className="font-mono font-semibold text-xs text-slate-800 dark:text-slate-200">{p.payoutCode}</span></TableCell>
                                    <TableCell>{p.supplierName}</TableCell>
                                    <TableCell>{day(p.payoutDate)}</TableCell>
                                    <TableCell>{MODE_LABELS[p.paymentMode]}</TableCell>
                                    <TableCell>{p.reference || "-"}</TableCell>
                                    <TableCell><StatusBadge status={p.status} /></TableCell>
                                    <TableCell className="text-right"><Money value={p.amount} /></TableCell>
                                    <TableCell className="text-right">{p.status === "POSTED" && can("Owner Payouts", "Edit") && <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setReason(""); setToReverse(p); }}>Reverse</Button>}</TableCell>
                                </TableRow>
                            ))}
                            {!payouts.data?.payouts?.length && <EmptyRow cols={8} loading={payouts.isLoading} text="No payouts recorded." />}
                        </TableBody>
                    </Table>
                </TableShell>
            </TabsContent>

            <StatementDialog open={stmtOpen} onClose={() => setStmtOpen(false)} onCreated={refresh} />
            <PayoutDialog open={payOpen} onClose={() => setPayOpen(false)} onCreated={refresh} />
            {payoutViewId && <PayoutView id={payoutViewId} onClose={() => setPayoutViewId(null)} />}
            {viewId && <StatementView id={viewId} onClose={() => setViewId(null)} onChanged={refresh} />}
            <ReasonDialog
                open={!!toReverse}
                onOpenChange={(o) => !o && setToReverse(null)}
                title={`Reverse ${toReverse?.payoutCode || "payout"}?`}
                description="The payout stays on record as reversed and its amount returns to the statements' balances."
                reason={reason} setReason={setReason} confirmLabel="Reverse Payout" busy={reversing} onConfirm={reverse}
            />
        </Tabs>
    );
}
