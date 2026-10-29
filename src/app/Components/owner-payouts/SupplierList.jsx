"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Pencil, Plus, Trash2, Download, Search, Eye } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Badge } from "@/app/Components/ui/badge";
import { Textarea } from "@/app/Components/ui/textarea";
import { Label } from "@/app/Components/ui/label";
import { Switch } from "@/app/Components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/app/Components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { SupplierView } from "./SupplierView";
import { api, Field, SelectField, TermsFields, emptyTerms, Money, METHOD_LABELS, TableShell, headClass, rowClass, chipClass, Spinner, ConfirmDialog } from "./shared";

const blankForm = { name: "", company: "", trn: "", contact: "", email: "", address: "", bankName: "", bankAccount: "", iban: "", paymentTermsDays: 30, status: "ACTIVE", isVehicleOwner: true, notes: "", ...emptyTerms };
const STATUS_OPTIONS = [{ value: "ACTIVE", label: "Active" }, { value: "INACTIVE", label: "Inactive" }];

export function SupplierList() {
    const { can } = usePermissions();
    const qc = useQueryClient();
    const [search, setSearch] = useState("");
    const [editing, setEditing] = useState(null); // null = closed, {} = new
    const [form, setForm] = useState(blankForm);
    const [saving, setSaving] = useState(false);
    const [toDelete, setToDelete] = useState(null);
    const [viewId, setViewId] = useState(null);

    const { data, isLoading, error } = useQuery({
        queryKey: ["suppliers", search],
        queryFn: () => api(`/api/suppliers?search=${encodeURIComponent(search)}`),
    });
    const refresh = () => qc.invalidateQueries({ queryKey: ["suppliers"] });

    const openForm = (s) => {
        setEditing(s || {});
        setForm(s ? { ...blankForm, ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v ?? ""])) } : blankForm);
    };
    const save = async () => {
        setSaving(true);
        try {
            await api(editing.id ? `/api/suppliers/${editing.id}` : "/api/suppliers", { method: editing.id ? "PUT" : "POST", body: form });
            toast.success(editing.id ? "Owner updated" : "Owner created");
            setEditing(null);
            refresh();
        } catch (e) { toast.error(e.message); } finally { setSaving(false); }
    };
    const remove = async () => {
        const s = toDelete;
        setToDelete(null);
        try { await api(`/api/suppliers/${s.id}`, { method: "DELETE" }); toast.success("Owner deleted"); refresh(); } catch (e) { toast.error(e.message); }
    };
    const importFromVehicles = async () => {
        try {
            const r = await api("/api/suppliers/import-from-vehicles", { method: "POST" });
            toast.success(`Created ${r.created} owner(s), linked ${r.linkedVehicles} vehicle(s)`);
            refresh();
        } catch (e) { toast.error(e.message); }
    };
    const set = (patch) => setForm((f) => ({ ...f, ...patch }));

    if (error) return <p className="text-sm text-destructive">{error.message}</p>;
    const suppliers = data?.suppliers || [];
    return (
        <div className="space-y-4">
            <div className="flex flex-col md:flex-row gap-4 md:items-end">
                <div className="relative w-full md:max-w-sm">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input className="pl-9 bg-white/50 dark:bg-slate-900/50" placeholder="Search name, company, TRN..." value={search} onChange={(e) => setSearch(e.target.value)} />
                </div>
                <div className="md:ml-auto flex flex-wrap gap-2">
                    {can("Suppliers", "Add") && <Button variant="outline" onClick={importFromVehicles}><Download className="mr-2 h-4 w-4" />Import owners from vehicles</Button>}
                    {can("Suppliers", "Add") && <Button onClick={() => openForm(null)}><Plus className="mr-2 h-4 w-4" />Add Owner</Button>}
                </div>
            </div>

            <TableShell>
                <Table>
                    <TableHeader className={headClass}>
                        <TableRow className="hover:bg-transparent border-slate-200/60 dark:border-slate-800/60">
                            <TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>TRN</TableHead><TableHead>Payout method</TableHead>
                            <TableHead className="text-right">Vehicles</TableHead><TableHead className="text-right">Approved</TableHead>
                            <TableHead className="text-right">Paid</TableHead><TableHead className="text-right">Balance</TableHead><TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {isLoading ? (
                            <TableRow><TableCell colSpan={9} className="h-24"><Spinner /></TableCell></TableRow>
                        ) : suppliers.length === 0 ? (
                            <TableRow><TableCell colSpan={9} className="h-24 text-center">No owners found.</TableCell></TableRow>
                        ) : suppliers.map((s) => (
                            <TableRow key={s.id} className={rowClass}>
                                <TableCell><span className="font-mono font-semibold text-xs text-slate-800 dark:text-slate-200">{s.supplierCode}</span></TableCell>
                                <TableCell>
                                    <div className="font-medium">{s.name} {s.status === "INACTIVE" && <Badge variant="outline" className={chipClass("INACTIVE")}>Inactive</Badge>}</div>
                                    {s.company && <div className="text-xs text-muted-foreground">{s.company}</div>}
                                </TableCell>
                                <TableCell>{s.trn || "-"}</TableCell>
                                <TableCell className="text-xs">{s.payoutMethod ? METHOD_LABELS[s.payoutMethod] : <span className="text-muted-foreground">Company default</span>}</TableCell>
                                <TableCell className="text-right">{s.vehicleCount}</TableCell>
                                <TableCell className="text-right"><Money value={s.approvedTotal} /></TableCell>
                                <TableCell className="text-right"><Money value={s.paidTotal} /></TableCell>
                                <TableCell className="text-right font-semibold"><Money value={s.balance} /></TableCell>
                                <TableCell className="text-right">
                                    <div className="flex justify-end gap-2">
                                        <Button variant="ghost" size="icon" title="View details" onClick={() => setViewId(s.id)}><Eye className="h-4 w-4" /></Button>
                                        {can("Suppliers", "Edit") && <Button variant="ghost" size="icon" title="Edit" onClick={() => openForm(s)}><Pencil className="h-4 w-4" /></Button>}
                                        {can("Suppliers", "Delete") && <Button variant="ghost" size="icon" title="Delete" onClick={() => setToDelete(s)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
                                    </div>
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </TableShell>

            <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
                <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>{editing?.id ? `Edit ${editing.supplierCode}` : "Add Owner / Supplier"}</DialogTitle>
                        <DialogDescription>Contact and bank details, and how this owner is paid.</DialogDescription>
                    </DialogHeader>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Field label="Name *"><Input value={form.name} onChange={(e) => set({ name: e.target.value })} /></Field>
                        <Field label="Company"><Input value={form.company} onChange={(e) => set({ company: e.target.value })} /></Field>
                        <Field label="TRN"><Input value={form.trn} onChange={(e) => set({ trn: e.target.value })} /></Field>
                        <Field label="Contact"><Input value={form.contact} onChange={(e) => set({ contact: e.target.value })} /></Field>
                        <Field label="Email"><Input type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} /></Field>
                        <Field label="Payment terms (days)"><Input type="number" min="0" value={form.paymentTermsDays} onChange={(e) => set({ paymentTermsDays: e.target.value })} /></Field>
                        <Field label="Bank"><Input value={form.bankName} onChange={(e) => set({ bankName: e.target.value })} /></Field>
                        <Field label="Account no."><Input value={form.bankAccount} onChange={(e) => set({ bankAccount: e.target.value })} /></Field>
                        <Field label="IBAN"><Input value={form.iban} onChange={(e) => set({ iban: e.target.value })} /></Field>
                        <Field label="Status"><SelectField value={form.status} onChange={(x) => set({ status: x })} options={STATUS_OPTIONS} /></Field>
                        <div className="sm:col-span-2 flex items-center justify-between rounded-lg border p-3">
                            <div>
                                <Label>Vehicle owner</Label>
                                <p className="text-xs text-muted-foreground">On for owners of third-party vehicles (payout statements). Off for other suppliers such as workshops, who only appear on expenses and maintenance.</p>
                            </div>
                            <Switch checked={!!form.isVehicleOwner} onCheckedChange={(v) => set({ isVehicleOwner: v })} />
                        </div>
                        <div className="sm:col-span-2"><Field label="Address"><Textarea value={form.address} onChange={(e) => set({ address: e.target.value })} rows={2} /></Field></div>
                    </div>
                    <div className="border-t pt-4 space-y-3">
                        <div>
                            <h4 className="font-medium">Payout terms for this owner</h4>
                            <p className="text-xs text-muted-foreground">Leave on the company default (Settings &gt; Third-Party Payouts) unless this owner is paid differently. A vehicle can override these again.</p>
                        </div>
                        <TermsFields value={form} onChange={(t) => set(t)} inheritLabel="Use company default" />
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
                        <Button onClick={save} disabled={saving || !form.name.trim()}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {viewId && <SupplierView id={viewId} onClose={() => setViewId(null)} onEdit={can("Suppliers", "Edit") ? (s) => { setViewId(null); openForm(s); } : undefined} />}

            <ConfirmDialog
                open={!!toDelete}
                onOpenChange={(o) => !o && setToDelete(null)}
                description={`This will permanently delete ${toDelete?.name || "this owner"}. Owners with vehicles or statements cannot be deleted; mark them inactive instead.`}
                confirmLabel="Delete Permanently"
                onConfirm={remove}
            />
        </div>
    );
}
