"use client";
import { useRef, useState } from "react";
import { Download, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Button } from "@/app/Components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/app/Components/ui/dialog";
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
import { excelDateToIso } from "@/app/lib/import-export/core";

const MAX_FILE_BYTES = 5 * 1024 * 1024;

async function downloadFile(url, fallbackName) {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || "Download failed");
    }
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || fallbackName;
    const href = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
}

/** Reads the first sheet ("Data" if present) of an .xlsx/.xls/.csv file into header-keyed rows. */
async function readWorkbookRows(file) {
    const XLSX = await import("xlsx");
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
    const sheetName = wb.SheetNames.find((n) => n.toLowerCase() === "data") || wb.SheetNames[0];
    if (!sheetName) throw new Error("The workbook has no sheets.");
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { raw: true, defval: null });
    return rows.map((row) => {
        const out = {};
        for (const [h, v] of Object.entries(row)) out[h] = v instanceof Date ? excelDateToIso(v) : v;
        return out;
    });
}

/**
 * Export / Import / sample-download buttons for a list page.
 * `entity` is the key in src/app/lib/import-export/registry.js; `module` + `createAction` mirror the
 * permission the server enforces (View to export, the module's create permission to import).
 */
export function ImportExportButtons({ entity, module, createAction = "Add", label }) {
    const { can } = usePermissions();
    const router = useRouter();
    const queryClient = useQueryClient();
    const fileRef = useRef(null);
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [rows, setRows] = useState(null);
    const [fileName, setFileName] = useState("");
    const [result, setResult] = useState(null);

    const canExport = can(module, "View");
    const canImport = can(module, createAction);
    if (!canExport && !canImport) return null;

    const base = `/api/import-export/${entity}`;

    const reset = () => { setRows(null); setFileName(""); setResult(null); if (fileRef.current) fileRef.current.value = ""; };

    const post = async (payload, dryRun) => {
        const res = await fetch(`${base}/import${dryRun ? "?dryRun=1" : ""}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rows: payload }),
        });
        const data = await res.json().catch(() => ({ message: "Unexpected server response" }));
        return { ok: res.ok && data.ok, data };
    };

    const handleExport = async () => {
        setExporting(true);
        try {
            await downloadFile(`${base}/export`, `${entity}-export.xlsx`);
        } catch (e) {
            toast.error(e.message);
        } finally {
            setExporting(false);
        }
    };

    const handleSample = async () => {
        try {
            await downloadFile(`${base}/template`, `${entity}-import-sample.xlsx`);
        } catch (e) {
            toast.error(e.message);
        }
    };

    const handleFile = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setRows(null); setResult(null); // keep the chosen file shown in the picker
        if (file.size > MAX_FILE_BYTES) {
            toast.error("File is too large (5 MB max).");
            return;
        }
        setFileName(file.name);
        setBusy(true);
        try {
            const parsed = await readWorkbookRows(file);
            setRows(parsed);
            const { data } = await post(parsed, true);
            setResult(data);
        } catch (err) {
            setResult({ ok: false, message: err.message || "Could not read the file." });
        } finally {
            setBusy(false);
        }
    };

    const handleImport = async () => {
        setBusy(true);
        try {
            const { ok, data } = await post(rows, false);
            if (ok) {
                toast.success(`Imported ${data.imported} ${label.toLowerCase()} record(s).`);
                queryClient.invalidateQueries();
                router.refresh();
                setOpen(false);
                reset();
            } else {
                setResult(data);
            }
        } catch {
            toast.error("Import failed. Nothing was saved.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            {canExport && (
                <Button variant="outline" onClick={handleExport} disabled={exporting}>
                    {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />} Export
                </Button>
            )}
            {canImport && (
                <Button variant="outline" onClick={() => { reset(); setOpen(true); }}>
                    <Upload className="mr-2 h-4 w-4" /> Import
                </Button>
            )}

            <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) reset(); }}>
                <DialogContent className="sm:max-w-xl">
                    <DialogHeader>
                        <DialogTitle>Import {label} from Excel</DialogTitle>
                        <DialogDescription>
                            Start from the sample file: it has the exact headers, example rows and an Instructions sheet
                            listing allowed values. Import only adds new records; nothing is saved unless every row is valid.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-4">
                        <Button variant="secondary" className="w-full justify-start" onClick={handleSample}>
                            <FileSpreadsheet className="mr-2 h-4 w-4" /> Download sample Excel file
                        </Button>

                        <div>
                            <input
                                ref={fileRef}
                                type="file"
                                accept=".xlsx,.xls,.csv"
                                onChange={handleFile}
                                className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:py-1.5 file:text-sm"
                            />
                        </div>

                        {busy && !result && (
                            <p className="flex items-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Checking {fileName}...</p>
                        )}

                        {result?.ok && (
                            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">
                                {result.total} row(s) in {fileName} are valid and ready to import.
                            </div>
                        )}
                        {result && !result.ok && (
                            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm space-y-2">
                                <p className="font-medium">{result.message || "The file could not be imported."}</p>
                                {result.errors?.length > 0 && (
                                    <ul className="max-h-56 overflow-y-auto space-y-1 text-xs">
                                        {result.errors.map((er, i) => (
                                            <li key={i}><span className="font-semibold">Row {er.row}:</span> {er.message}</li>
                                        ))}
                                        {result.errorCount > result.errors.length && (
                                            <li className="text-muted-foreground">...and {result.errorCount - result.errors.length} more.</li>
                                        )}
                                    </ul>
                                )}
                            </div>
                        )}
                        {result?.ignoredColumns?.length > 0 && (
                            <p className="text-xs text-muted-foreground">Ignored columns: {result.ignoredColumns.join(", ")}</p>
                        )}
                    </div>

                    <DialogFooter>
                        <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
                        <Button onClick={handleImport} disabled={busy || !result?.ok}>
                            {busy && result?.ok && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Import {result?.ok ? `${result.total} row(s)` : ""}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
}
