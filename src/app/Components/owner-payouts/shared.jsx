"use client";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { Input } from "@/app/Components/ui/input";
import { Label } from "@/app/Components/ui/label";
import { Button } from "@/app/Components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/Components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/app/Components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/app/Components/ui/alert-dialog";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { useSettings } from "@/app/Components/providers/SettingsProvider";

export const METHOD_LABELS = {
    FIXED_RATE: "Fixed rate (per day / hour)",
    PERCENT_OF_BILLED: "Percentage of billed amount",
    FIXED_MONTHLY: "Fixed monthly amount",
};
export const MODE_LABELS = { CASH: "Cash", BANK_TRANSFER: "Bank transfer", CHEQUE: "Cheque", ONLINE: "Online" };

export const fmt = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// 'YYYY-MM-DD' (as sent by the API) -> dd/MM/yyyy, parsed as a local calendar date so no timezone shift.
export const day = (d) => {
    const m = String(d || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? format(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])), "dd/MM/yyyy") : "";
};
// Timestamp (created / approved / reversed at) -> local dd/MM/yyyy HH:mm.
export const ts = (d) => (d ? format(new Date(d), "dd/MM/yyyy HH:mm") : "");
// Date from the date picker -> 'YYYY-MM-DD' in local time (toISOString would shift a day back east of UTC).
export const toYmd = (d) => (d ? format(d, "yyyy-MM-dd") : "");
export const today = () => format(new Date(), "yyyy-MM-dd");
export const monthStart = () => { const n = new Date(); return format(new Date(n.getFullYear(), n.getMonth(), 1), "yyyy-MM-dd"); };

// Same status chips as the Expenses list: slate for draft/neutral, brand yellow for the "good" state.
const CHIP = {
    DRAFT: "bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 font-medium",
    APPROVED: "bg-[#fec63b]/10 text-slate-950 font-medium border-[#fec63b]/40 dark:bg-[#fec63b]/20 dark:text-slate-100 dark:border-[#fec63b]/40",
    POSTED: "bg-[#fec63b]/10 text-slate-950 font-medium border-[#fec63b]/40 dark:bg-[#fec63b]/20 dark:text-slate-100 dark:border-[#fec63b]/40",
    CANCELLED: "bg-red-100 text-slate-900 border-red-200 font-medium dark:bg-red-950/40 dark:text-red-300 dark:border-red-800",
    REVERSED: "bg-red-100 text-slate-900 border-red-200 font-medium dark:bg-red-950/40 dark:text-red-300 dark:border-red-800",
    ACTIVE: "bg-[#fec63b]/10 text-slate-950 font-medium border-[#fec63b]/40 dark:bg-[#fec63b]/20 dark:text-slate-100 dark:border-[#fec63b]/40",
    INACTIVE: "bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 font-medium",
};
export const chipClass = (status) => CHIP[status] || CHIP.DRAFT;

// Throws the server's message so callers can toast it.
export async function api(url, options) {
    const res = await fetch(url, options && options.body && typeof options.body !== "string"
        ? { ...options, headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.body) }
        : options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || "Request failed");
    return data;
}

export function Field({ label, children, hint }) {
    return (
        <div className="space-y-2">
            <Label>{label}</Label>
            {children}
            {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
    );
}

export function Spinner({ className = "" }) {
    return <div className={`flex items-center justify-center text-muted-foreground ${className}`}><Loader2 className="h-6 w-6 animate-spin text-[#fec63b]" /></div>;
}

export function Money({ value }) {
    const { currencySymbol } = useSettings();
    return <span className="inline-flex items-center gap-1"><CurrencySymbol symbol={currencySymbol} />{fmt(value)}</span>;
}

// The system's list container (see ExpenseList): rounded bordered shell around a Table.
export function TableShell({ children }) {
    return <div className="rounded-2xl border border-slate-200/60 dark:border-slate-800/60 overflow-x-auto bg-white/50 dark:bg-slate-900/50 backdrop-blur-sm">{children}</div>;
}
export const headClass = "bg-slate-50/50 dark:bg-slate-900/50 hover:bg-slate-50/70 dark:hover:bg-slate-900/70";
export const rowClass = "group hover:bg-slate-50/50 dark:hover:bg-slate-800/50 border-slate-200/60 dark:border-slate-800/60 transition-colors";

// shadcn Select with plain string values. A "" option (e.g. "Inherit") is mapped to a sentinel because Radix forbids "".
const NONE = "__none__";
export function SelectField({ value, onChange, options, placeholder = "Select", disabled }) {
    const v = value === "" || value === null || value === undefined ? (options.some((o) => o.value === "") ? NONE : undefined) : String(value);
    return (
        <Select value={v} onValueChange={(x) => onChange(x === NONE ? "" : x)} disabled={disabled}>
            <SelectTrigger className="w-full"><SelectValue placeholder={placeholder} /></SelectTrigger>
            <SelectContent>
                {options.map((o) => <SelectItem key={o.value === "" ? NONE : o.value} value={o.value === "" ? NONE : String(o.value)}>{o.label}</SelectItem>)}
            </SelectContent>
        </Select>
    );
}

// Confirmation popup in the system's AlertDialog style (brand button), replacing window.confirm.
export function ConfirmDialog({ open, onOpenChange, title = "Are you absolutely sure?", description, confirmLabel = "Confirm", onConfirm }) {
    return (
        <AlertDialog open={open} onOpenChange={onOpenChange}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{title}</AlertDialogTitle>
                    <AlertDialogDescription>{description}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={onConfirm} className="bg-[#fec63b] hover:bg-[#e5a200] text-slate-950">{confirmLabel}</AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}

// Dialog that asks for a required reason, replacing window.prompt.
export function ReasonDialog({ open, onOpenChange, title, description, reason, setReason, confirmLabel, busy, onConfirm }) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    {description && <DialogDescription>{description}</DialogDescription>}
                </DialogHeader>
                <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={255} /></Field>
                <DialogFooter>
                    <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
                    <Button disabled={busy || !reason.trim()} onClick={onConfirm}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{confirmLabel}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

const RATE_TYPES = [{ value: "DAILY", label: "Per day (DTL days)" }, { value: "HOURLY", label: "Per hour (worked hours)" }];

// Method + amounts for a payout rule. `value` holds strings ("" = inherit); `inheritLabel` set => a blank method is allowed.
export function TermsFields({ value, onChange, inheritLabel }) {
    const v = value || {};
    const set = (patch) => onChange({ ...v, ...patch });
    const method = v.payoutMethod || "";
    const methodOptions = [...(inheritLabel ? [{ value: "", label: inheritLabel }] : []), ...Object.entries(METHOD_LABELS).map(([k, l]) => ({ value: k, label: l }))];
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Payout method">
                <SelectField value={method} onChange={(x) => set({ payoutMethod: x })} options={methodOptions} />
            </Field>
            {(method === "FIXED_RATE" || (!method && inheritLabel)) && (
                <>
                    <Field label="Rate type" hint={inheritLabel ? "Blank = inherit" : undefined}>
                        <SelectField value={v.payoutRateType || ""} onChange={(x) => set({ payoutRateType: x })} options={inheritLabel ? [{ value: "", label: "Inherit" }, ...RATE_TYPES] : RATE_TYPES} />
                    </Field>
                    <Field label="Rate" hint={inheritLabel ? "Blank = inherit" : "Flat: no overtime or weekend multipliers"}>
                        <Input type="number" min="0" step="0.01" value={v.payoutRate ?? ""} onChange={(e) => set({ payoutRate: e.target.value })} />
                    </Field>
                </>
            )}
            {(method === "PERCENT_OF_BILLED" || (!method && inheritLabel)) && (
                <Field label="Percentage of billed (%)" hint={inheritLabel ? "Blank = inherit" : "Of the vehicle's amount on generated timesheets"}>
                    <Input type="number" min="0" max="100" step="0.01" value={v.payoutPercentage ?? ""} onChange={(e) => set({ payoutPercentage: e.target.value })} />
                </Field>
            )}
            {(method === "FIXED_MONTHLY" || (!method && inheritLabel)) && (
                <Field label="Monthly amount" hint={inheritLabel ? "Blank = inherit" : "Part months are pro-rated"}>
                    <Input type="number" min="0" step="0.01" value={v.payoutMonthlyAmount ?? ""} onChange={(e) => set({ payoutMonthlyAmount: e.target.value })} />
                </Field>
            )}
        </div>
    );
}

export const emptyTerms = { payoutMethod: "", payoutRateType: "", payoutRate: "", payoutPercentage: "", payoutMonthlyAmount: "" };
