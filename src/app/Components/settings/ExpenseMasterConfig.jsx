"use client";
import { useState, useEffect, useMemo } from "react";
import { Plus, Trash2, Edit2, Receipt, CornerDownRight } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Label } from "@/app/Components/ui/label";
import { Switch } from "@/app/Components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/Components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/app/Components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/app/Components/ui/dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/Components/ui/card";
import { Badge } from "@/app/Components/ui/badge";
import { useSettings } from "@/app/Components/providers/SettingsProvider";

const TOP = "none";

// Expense categories with one level of sub-categories (like SalesERP). The expense stores the leaf: the sub-category when
// there is one, otherwise the category itself. "VAT applicable by default" pre-ticks the VAT switch on the expense form.
export function ExpenseMasterConfig() {
    const { settings } = useSettings();
    const vatEnabled = !!settings?.enableVat;
    const [types, setTypes] = useState([]);
    const [loading, setLoading] = useState(true);
    const [open, setOpen] = useState(false);
    const [editingType, setEditingType] = useState(null);
    const [form, setForm] = useState({ name: "", parentId: TOP, vatDefault: false, isActive: true });
    const [submitting, setSubmitting] = useState(false);
    const [deleteId, setDeleteId] = useState(null);

    const fetchTypes = async () => {
        try {
            const res = await fetch("/api/settings/master/expense");
            const data = await res.json();
            setTypes(Array.isArray(data) ? data : []);
        } catch (error) {
            toast.error("Failed to load expense categories");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchTypes();
    }, []);

    const { parents, childrenOf } = useMemo(() => {
        const parents = types.filter((t) => !t.parentId);
        const childrenOf = (id) => types.filter((t) => t.parentId === id);
        return { parents, childrenOf };
    }, [types]);

    const handleSubmit = async () => {
        if (!form.name.trim()) return;
        setSubmitting(true);
        try {
            const url = editingType ? `/api/settings/master/expense/${editingType.id}` : "/api/settings/master/expense";
            const res = await fetch(url, {
                method: editingType ? "PUT" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: form.name.trim(),
                    parentId: form.parentId === TOP ? null : Number(form.parentId),
                    vatDefault: form.vatDefault,
                    ...(editingType ? { isActive: form.isActive } : {}),
                }),
            });
            if (res.ok) {
                toast.success(editingType ? "Category updated" : "Category created");
                setOpen(false);
                setEditingType(null);
                fetchTypes();
            } else {
                const data = await res.json();
                toast.error(data.message || "Failed to save category");
            }
        } catch (error) {
            toast.error("Error saving category");
        } finally {
            setSubmitting(false);
        }
    };

    const confirmDelete = async () => {
        if (!deleteId) return;
        try {
            const res = await fetch(`/api/settings/master/expense/${deleteId}`, { method: "DELETE" });
            if (res.ok) {
                toast.success("Category deleted");
                fetchTypes();
            } else {
                const data = await res.json();
                toast.error(data.message || "Failed to delete");
            }
        } catch (error) {
            toast.error("Error deleting category");
        } finally {
            setDeleteId(null);
        }
    };

    const openCreate = (parentId = TOP) => {
        setEditingType(null);
        setForm({ name: "", parentId: String(parentId), vatDefault: false, isActive: true });
        setOpen(true);
    };

    const openEdit = (type) => {
        setEditingType(type);
        setForm({ name: type.name, parentId: type.parentId ? String(type.parentId) : TOP, vatDefault: !!type.vatDefault, isActive: !!type.isActive });
        setOpen(true);
    };

    const hasChildren = editingType ? childrenOf(editingType.id).length > 0 : false;

    const row = (type, isChild) => (
        <TableRow key={type.id}>
            <TableCell className="font-medium">
                <span className={isChild ? "inline-flex items-center gap-2 pl-6 text-slate-700 dark:text-slate-300" : ""}>
                    {isChild && <CornerDownRight className="h-3.5 w-3.5 text-muted-foreground" />}
                    {type.name}
                </span>
            </TableCell>
            <TableCell>{type.vatDefault ? <Badge variant="outline">VAT</Badge> : <span className="text-muted-foreground">-</span>}</TableCell>
            <TableCell>
                <Badge variant={type.isActive ? "default" : "secondary"}>{type.isActive ? "Active" : "Inactive"}</Badge>
            </TableCell>
            <TableCell className="text-right">
                <div className="flex justify-end gap-2">
                    {!isChild && (
                        <Button variant="ghost" size="icon" title="Add sub-category" onClick={() => openCreate(type.id)}>
                            <Plus className="h-4 w-4" />
                        </Button>
                    )}
                    <Button variant="ghost" size="icon" title="Edit" onClick={() => openEdit(type)}>
                        <Edit2 className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" title="Delete" onClick={() => setDeleteId(type.id)} className="text-red-500 hover:text-red-700 hover:bg-red-50">
                        <Trash2 className="h-4 w-4" />
                    </Button>
                </div>
            </TableCell>
        </TableRow>
    );

    return (
        <Card className="border-slate-200/60 dark:border-slate-800/60 bg-white/50 dark:bg-slate-900/50 backdrop-blur-sm shadow-sm rounded-2xl overflow-hidden">
            <CardHeader className="flex flex-row items-center justify-between pb-4">
                <CardTitle className="text-base sm:text-lg font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2.5">
                    <div className="p-1.5 rounded-lg bg-[#fec63b] text-white shrink-0 flex items-center justify-center shadow-sm">
                        <Receipt className="h-4 w-4 text-white" />
                    </div>
                    <span>Expense Categories</span>
                </CardTitle>
                <Button size="sm" onClick={() => openCreate()} className="bg-[#fec63b] hover:bg-[#e5a200] text-slate-950 font-medium">
                    <Plus className="mr-2 h-4 w-4" /> Add Category
                </Button>
            </CardHeader>
            <CardContent>
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>Category / Sub-category</TableHead>
                            <TableHead>VAT by default</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead className="w-[140px] text-right">Actions</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {loading ? (
                            <TableRow><TableCell colSpan={4} className="text-center py-4">Loading...</TableCell></TableRow>
                        ) : parents.length === 0 ? (
                            <TableRow><TableCell colSpan={4} className="text-center py-4 text-slate-500">No categories found</TableCell></TableRow>
                        ) : (
                            parents.flatMap((p) => [row(p, false), ...childrenOf(p.id).map((c) => row(c, true))])
                        )}
                    </TableBody>
                </Table>
            </CardContent>

            <Dialog open={open} onOpenChange={(val) => { setOpen(val); if (!val) setEditingType(null); }}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{editingType ? "Edit Category" : "Add Category"}</DialogTitle>
                        <DialogDescription>
                            Names are unique across categories and sub-categories. An expense is saved against the sub-category when one is chosen.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 py-2">
                        <div className="space-y-2">
                            <Label>Name</Label>
                            <Input placeholder="e.g. Fuel, or Diesel" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
                        </div>
                        <div className="space-y-2">
                            <Label>Parent category</Label>
                            <Select value={form.parentId} onValueChange={(v) => setForm((f) => ({ ...f, parentId: v }))} disabled={hasChildren}>
                                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value={TOP}>None (top-level category)</SelectItem>
                                    {parents.filter((p) => !editingType || p.id !== editingType.id).map((p) => (
                                        <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            {hasChildren && <p className="text-xs text-muted-foreground">This category has sub-categories, so it stays top-level.</p>}
                        </div>
                        <div className="flex items-center justify-between rounded-lg border p-3">
                            <div>
                                <Label>VAT applicable by default</Label>
                                <p className="text-xs text-muted-foreground">
                                    {vatEnabled ? "New expenses in this category start with VAT ticked." : "Company VAT is off (Settings > Company), so this has no effect yet."}
                                </p>
                            </div>
                            <Switch checked={form.vatDefault} onCheckedChange={(v) => setForm((f) => ({ ...f, vatDefault: v }))} />
                        </div>
                        {editingType && (
                            <div className="flex items-center justify-between rounded-lg border p-3">
                                <Label>Active</Label>
                                <Switch checked={form.isActive} onCheckedChange={(v) => setForm((f) => ({ ...f, isActive: v }))} />
                            </div>
                        )}
                        <Button onClick={handleSubmit} disabled={submitting || !form.name.trim()}>
                            {submitting ? "Saving..." : "Save"}
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>

            <AlertDialog open={!!deleteId} onOpenChange={(o) => !o && setDeleteId(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This action cannot be undone. This will permanently delete the category. Categories with sub-categories or used by expenses cannot be deleted.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={confirmDelete} className="bg-[#fec63b] hover:bg-[#e5a200] text-slate-950">
                            Delete
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </Card>
    );
}
