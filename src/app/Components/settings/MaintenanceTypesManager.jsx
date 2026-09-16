"use client";
import { useState, useEffect } from "react";
import { Plus, Trash2, Edit2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/app/Components/ui/button";
import { Input } from "@/app/Components/ui/input";
import { Switch } from "@/app/Components/ui/switch";
import { Label } from "@/app/Components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, } from "@/app/Components/ui/table";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, } from "@/app/Components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription, } from "@/app/Components/ui/dialog";
import { Badge } from "@/app/Components/ui/badge";
export function MaintenanceTypesManager() {
    const [types, setTypes] = useState([]);
    const [loading, setLoading] = useState(true);
    const [open, setOpen] = useState(false);
    const [editingType, setEditingType] = useState(null);
    // Form state
    const [name, setName] = useState("");
    const [isRoutine, setIsRoutine] = useState(false);
    const [intervalDays, setIntervalDays] = useState("");
    const [submitting, setSubmitting] = useState(false);
    // Delete state
    const [deleteId, setDeleteId] = useState(null);
    const fetchTypes = async () => {
        try {
            const res = await fetch("/api/master-config/maintenance-types");
            const data = await res.json();
            setTypes(Array.isArray(data) ? data : []);
        }
        catch (error) {
            toast.error("Failed to load maintenance types");
        }
        finally {
            setLoading(false);
        }
    };
    useEffect(() => {
        fetchTypes();
    }, []);
    const handleSubmit = async () => {
        if (!name.trim())
            return;
        if (isRoutine && (!intervalDays || parseInt(intervalDays, 10) <= 0)) {
            toast.error("Enter a valid reminder interval (days) for a routine maintenance type");
            return;
        }
        setSubmitting(true);
        try {
            const url = editingType
                ? `/api/master-config/maintenance-types/${editingType.id}`
                : "/api/master-config/maintenance-types";
            const method = editingType ? "PUT" : "POST";
            const res = await fetch(url, {
                method,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name, isRoutine, intervalDays: isRoutine ? parseInt(intervalDays, 10) : null }),
            });
            if (res.ok) {
                toast.success(editingType ? "Type updated" : "Type created");
                setName("");
                setIsRoutine(false);
                setIntervalDays("");
                setEditingType(null);
                setOpen(false);
                fetchTypes();
            }
            else {
                const data = await res.json().catch(() => null);
                toast.error(data?.message || "Failed to save type");
            }
        }
        catch (error) {
            toast.error("Error saving type");
        }
        finally {
            setSubmitting(false);
        }
    };
    const confirmDelete = async () => {
        if (!deleteId)
            return;
        try {
            const res = await fetch(`/api/master-config/maintenance-types/${deleteId}`, {
                method: "DELETE",
            });
            if (res.ok) {
                toast.success("Maintenance type deleted");
                fetchTypes();
            }
            else {
                const data = await res.json();
                toast.error(data.message || "Failed to delete");
            }
        }
        catch (error) {
            toast.error("Error deleting type");
        }
        finally {
            setDeleteId(null);
        }
    };
    const openEdit = (type) => {
        setEditingType(type);
        setName(type.name);
        setIsRoutine(!!type.isRoutine);
        setIntervalDays(type.intervalDays ? String(type.intervalDays) : "");
        setOpen(true);
    };
    return (<div className="space-y-4">
            <div className="flex justify-between items-center">
                <h3 className="text-lg font-medium">Maintenance Types</h3>
                <Dialog open={open} onOpenChange={(val) => {
            setOpen(val);
            if (!val) {
                setEditingType(null);
                setName("");
                setIsRoutine(false);
                setIntervalDays("");
            }
        }}>
                    <DialogTrigger asChild>
                        <Button size="sm"><Plus className="mr-2 h-4 w-4"/> Add Type</Button>
                    </DialogTrigger>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>{editingType ? "Edit Type" : "Add Maintenance Type"}</DialogTitle>
                            <DialogDescription>
                                Create categories for maintenance tasks (e.g., Service, Repair, Inspection).
                            </DialogDescription>
                        </DialogHeader>
                        <div className="space-y-4 py-4">
                            <Input placeholder="Type Name" value={name} onChange={(e) => setName(e.target.value)}/>
                            <div className="flex items-center justify-between rounded-lg border p-3">
                                <div className="space-y-0.5">
                                    <Label className="text-sm">Routine Maintenance</Label>
                                    <p className="text-xs text-muted-foreground">Any maintenance created with this type is tracked for a recurring reminder.</p>
                                </div>
                                <Switch checked={isRoutine} onCheckedChange={setIsRoutine}/>
                            </div>
                            {isRoutine && (<div className="space-y-1.5">
                                    <Label className="text-sm">Reminder Interval (days)</Label>
                                    <Input type="number" min="1" placeholder="e.g. 90" value={intervalDays} onChange={(e) => setIntervalDays(e.target.value)}/>
                                </div>)}
                            <Button onClick={handleSubmit} disabled={submitting}>
                                {submitting ? "Saving..." : "Save"}
                            </Button>
                        </div>
                    </DialogContent>
                </Dialog>
            </div>

            <div className="border rounded-md">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>Name</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Reminder</TableHead>
                            <TableHead className="w-[100px] text-right">Actions</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {loading ? (<TableRow>
                                <TableCell colSpan={4} className="text-center py-4">Loading...</TableCell>
                            </TableRow>) : types.length === 0 ? (<TableRow>
                                <TableCell colSpan={4} className="text-center py-4 text-muted-foreground">No types found</TableCell>
                            </TableRow>) : (types.map((type) => (<TableRow key={type.id}>
                                    <TableCell className="font-medium">{type.name}</TableCell>
                                    <TableCell>
                                        <Badge variant={type.isActive ? "default" : "secondary"}>
                                            {type.isActive ? "Active" : "Inactive"}
                                        </Badge>
                                    </TableCell>
                                    <TableCell>
                                        {type.isRoutine
                                            ? <Badge variant="outline" className="text-primary border-primary/30">Every {type.intervalDays}d</Badge>
                                            : <span className="text-xs text-muted-foreground">One-off</span>}
                                    </TableCell>
                                    <TableCell className="text-right">
                                        <div className="flex justify-end gap-2">
                                            <Button variant="ghost" size="icon" onClick={() => openEdit(type)}>
                                                <Edit2 className="h-4 w-4"/>
                                            </Button>
                                            <Button variant="ghost" size="icon" onClick={() => setDeleteId(type.id)} className="text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-500/15">
                                                <Trash2 className="h-4 w-4"/>
                                            </Button>
                                        </div>
                                    </TableCell>
                                </TableRow>)))}
                    </TableBody>
                </Table>
            </div>

            <AlertDialog open={!!deleteId} onOpenChange={(open) => !open && setDeleteId(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This action cannot be undone. This will permanently delete the maintenance type.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={confirmDelete} className="bg-red-600 hover:bg-red-700">
                            Delete
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>);
}
