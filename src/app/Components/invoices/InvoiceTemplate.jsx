import { format } from "date-fns";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";

// Helper: format amount with official symbol for AED, else use currency code
function fmt(amount, currency) {
    const num = new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2 }).format(Number(amount) || 0);
    return num;
}

// Null-safe date formatting: a missing/invalid date yields "" instead of throwing (date-fns
// format() throws a RangeError on an Invalid Date, and new Date(null) would print 1970).
function fmtDate(value) {
    if (!value) return "";
    const d = new Date(value);
    return isNaN(d.getTime()) ? "" : format(d, "dd MMM yyyy");
}

export function InvoiceTemplate({ invoice, settings: settingsProp, companySettings: companyProp, branding: brandingProp }) {
    // Every nested object can be absent (deleted customer, unset settings): default to {} and
    // omit absent fields instead of crashing or printing placeholders.
    const customer = invoice.customer || {};
    const companySettings = companyProp || {};
    const settings = settingsProp || {};
    const branding = brandingProp || {};
    const items = Array.isArray(invoice.items) ? invoice.items : [];
    const pdfLogoUrl = companySettings?.pdfLogoUrl || branding?.logoUrl || "";
    const tableHeaderBg = "#37414f"; // same dark slate as PDF [55, 65, 81]
    return (<div className="bg-white text-black p-8 max-w-4xl mx-auto shadow-none print:shadow-none min-w-[768px]" id="invoice-template">
        {/* Header */}
        <div className="flex justify-between items-start mb-8">
            <div className="flex flex-col">
                {pdfLogoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={pdfLogoUrl} alt="Company Logo" className="h-16 object-contain mb-4 w-auto self-start" />) : (<h1 className="text-2xl font-bold mb-4">{branding.appName}</h1>)}
                <div className="text-sm text-gray-600 space-y-1">
                    <p className="font-bold text-gray-900">{companySettings.companyName}</p>
                    {companySettings.address && <p>{companySettings.address}</p>}
                    {(companySettings.city || companySettings.country) && <p>{[companySettings.city, companySettings.country].filter(Boolean).join(", ")}</p>}
                    {companySettings.phone && <p>Phone: {companySettings.phone}</p>}
                    {companySettings.companyEmail && <p>Email: {companySettings.companyEmail}</p>}
                    {companySettings.taxNumber && <p>TRN: {companySettings.taxNumber}</p>}
                </div>
            </div>

            <div className="text-right">
                <h1 className="text-4xl font-normal mb-4 text-black tracking-tight">
                    {invoice.vatEnabled ? "TAX INVOICE" : "INVOICE"}
                </h1>
                <div className="text-sm space-y-2">
                    <div className="flex justify-end gap-4">
                        <span className="text-gray-600">Invoice #:</span>
                        <span className="font-bold">{invoice.invoiceNumber}</span>
                    </div>
                    <div className="flex justify-end gap-4">
                        <span className="text-gray-600">Date:</span>
                        <span className="font-medium">{fmtDate(invoice.date) || "-"}</span>
                    </div>
                    <div className="flex justify-end gap-4">
                        <span className="text-gray-600">Due Date:</span>
                        <span className="font-medium">{fmtDate(invoice.dueDate) || "On Receipt"}</span>
                    </div>
                    {invoice.lpoNumber && (<div className="flex justify-end gap-4">
                        <span className="text-gray-600">LPO #:</span>
                        <span className="font-bold">{invoice.lpoNumber}</span>
                    </div>)}
                    {invoice.reference && (<div className="flex justify-end gap-4">
                        <span className="text-gray-600">Reference:</span>
                        <span className="font-medium">{invoice.reference}</span>
                    </div>)}

                </div>
            </div>
        </div>

        {/* Bill To */}
        <div className="flex justify-between mb-8 border-t border-b py-6 border-slate-200">
            <div className="w-1/2 space-y-1">
                <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Bill To</h3>
                {customer.companyName && <p className="font-bold text-lg text-slate-900">{customer.companyName}</p>}
                {customer.address && <p className="text-sm text-gray-600 whitespace-pre-line">{customer.address}</p>}
                {customer.phone && (
                    <p className="text-sm text-gray-600">
                        Phone: {customer.phoneCountryCode ? (customer.phoneCountryCode.startsWith('+') ? '' : '+') + customer.phoneCountryCode + ' ' : ''}{customer.phone}
                    </p>
                )}
                {customer.email && <p className="text-sm text-gray-600">{customer.email}</p>}
                {customer.trn && <p className="text-sm text-gray-600 font-medium">TRN: {customer.trn}</p>}
            </div>
            <div className="w-1/2 flex flex-col items-end text-right">
                <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Project Details</h3>
                <p className="font-medium text-slate-900">{invoice.project?.name || "General Project"}</p>
                {fmtDate(invoice.periodStart) && fmtDate(invoice.periodEnd) && (<p className="text-sm text-gray-600">
                    Period: {fmtDate(invoice.periodStart)} - {fmtDate(invoice.periodEnd)}
                </p>)}
                {settings.showTimesheetReference && (invoice.timesheets?.length > 0 || invoice.timesheet) && (<p className="text-sm text-gray-600 mt-1">
                    Timesheet{(invoice.timesheets?.length || 0) > 1 ? "s" : ""}: {(invoice.timesheets?.length > 0 ? invoice.timesheets : [invoice.timesheet]).map(t => t.timesheetCode).join(", ")}
                </p>)}
            </div>
        </div>

        {/* Table */}
        <div className="mb-8">
            <table className="w-full text-sm">
                <thead>
                    <tr className="border-b-2 text-white" style={{ backgroundColor: tableHeaderBg, borderColor: tableHeaderBg }}>
                        <th className="py-2 text-left w-[60%] pl-4">Description</th>
                        <th className="py-2 text-center w-[15%]">Day</th>
                        <th className="py-2 text-right w-[25%] pr-4">Amount</th>
                    </tr>
                </thead>
                <tbody className="text-slate-700">
                    {items.map((item, index) => (<tr key={index} className="border-b border-slate-100 last:border-0">
                        <td className="py-3 pr-4 pl-4 font-medium">
                            {item.description}
                        </td>
                        <td className="py-3 text-center">{Number(item.days) > 0 ? Number(item.days).toFixed(0) : "-"}</td>
                        <td className="py-3 text-right pr-4 font-semibold text-slate-900">
                            {fmt(item.total, companySettings.currency)}
                        </td>
                    </tr>))}
                </tbody>
                <tfoot>
                    <tr className="border-t-2 border-slate-800">
                        <td colSpan={1}></td>
                        <td className="py-4 text-right font-bold text-slate-800">Subtotal</td>
                        <td className="py-4 text-right font-bold text-slate-900 pr-4">
                            <span className="inline-flex items-center gap-1">
                                <CurrencySymbol symbol={companySettings.currencySymbol} />
                                {fmt(invoice.subtotal || invoice.totalAmount, companySettings.currency)}
                            </span>
                        </td>
                    </tr>
                    {!!invoice.vatEnabled && (<tr>
                        <td colSpan={1}></td>
                        <td className="py-2 text-right font-medium text-slate-600">
                            VAT ({invoice.vatPercentage}%)
                        </td>
                        <td className="py-2 text-right font-medium text-slate-900 pr-4">
                            <span className="inline-flex items-center gap-1">
                                <CurrencySymbol symbol={companySettings.currencySymbol} />
                                {fmt(invoice.vatAmount, companySettings.currency)}
                            </span>
                        </td>
                    </tr>)}
                    {invoice.adjustmentAmount && Number(invoice.adjustmentAmount) !== 0 && (
                        <tr>
                            <td colSpan={1}></td>
                            <td className="py-2 text-right font-medium text-slate-600 flex flex-col items-end">
                                Adjustment
                                {invoice.adjustmentNote && <span className="text-xs text-gray-400 font-normal">{invoice.adjustmentNote}</span>}
                            </td>
                            <td className="py-2 text-right font-medium text-slate-900 align-top pr-4">
                                <span className="inline-flex items-center gap-1">
                                    <CurrencySymbol symbol={companySettings.currencySymbol} />
                                    {fmt(invoice.adjustmentAmount, companySettings.currency)}
                                </span>
                            </td>
                        </tr>
                    )}
                    <tr>
                        <td colSpan={1}></td>
                        <td className="py-2 text-right font-bold text-lg text-slate-900 border-t border-slate-200">Total Due</td>
                        <td className="py-2 text-right font-bold text-lg text-slate-900 border-t border-slate-200 pr-4">
                            <span className="inline-flex items-center gap-1">
                                <CurrencySymbol symbol={companySettings.currencySymbol} />
                                {fmt(invoice.grandTotal || invoice.totalAmount, companySettings.currency)}
                            </span>
                        </td>
                    </tr>
                </tfoot>
            </table>
        </div>

        {invoice.hasDetourBlocks && (
            <div className="text-xs text-slate-500 italic mt-2 mb-6">
                * Important: For Detour blocks with bundle billing disabled, vehicles & operators are billed at hourly rates, whereas materials & labours are billed at daily rates.
            </div>
        )}

        {/* Footer */}
        <div className="grid grid-cols-2 gap-8 text-sm mt-12 pt-8 border-t border-slate-200">
            <div>
                {invoice.terms && (
                    <div className="mb-4">
                        <h4 className="font-bold text-slate-800 mb-2">Terms & Conditions</h4>
                        <p className="text-gray-600 whitespace-pre-line">{invoice.terms}</p>
                    </div>
                )}
            </div>
            <div className="text-right flex flex-col justify-end">
                <div className="h-16 border-b border-slate-300 mb-2 w-48 ml-auto"></div>
                <p className="font-medium text-slate-800">Authorized Signature</p>
                <p className="text-xs text-gray-500 mt-1">{companySettings.companyName}</p>
                {!!invoice.vatEnabled && companySettings.taxNumber && (<p className="text-xs text-gray-400 mt-1">TRN: {companySettings.taxNumber}</p>)}
            </div>
        </div>

        <div className="mt-12 text-center text-xs text-gray-400">
            <p>Use this invoice for all official tax and accounting purposes.</p>
        </div>
    </div>);
}
