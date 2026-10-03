import { format } from "date-fns";
import { CurrencySymbol } from "@/app/Components/ui/CurrencySymbol";
import { quoteSubtotalBeforeDiscount } from "@/app/lib/quote-helpers";

function fmt(amount) {
    return new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2 }).format(Number(amount || 0));
}

// Null-safe date formatting: a missing/invalid date yields "" instead of throwing.
function fmtDate(value) {
    if (!value) return "";
    const d = new Date(value);
    return isNaN(d.getTime()) ? "" : format(d, "dd MMM yyyy");
}

/**
 * On-screen HTML mirror of quote-pdf.js — both consume the SAME
 * buildQuoteDisplayItems() output (passed in as `quote.items`, already
 * display-transformed by the caller) so the screen and the PDF can never
 * diverge. Same 7-column layout as the PDF: a quote has to show its workings
 * (unit, qty, rate, discount, VAT%), not just a days-and-total column, because
 * the customer is deciding whether to accept it.
 */
export function QuoteTemplate({ quote, companySettings, branding }) {
    const pdfLogoUrl = companySettings?.pdfLogoUrl || branding?.logoUrl || "";
    const tableHeaderBg = "#37414f"; // same dark slate as the PDF [55, 65, 81]
    const currencySymbol = companySettings?.currencySymbol;

    return (<div className="bg-white text-black p-8 max-w-4xl mx-auto shadow-none print:shadow-none min-w-[768px]" id="quote-template">
        {/* Header */}
        <div className="flex justify-between items-start mb-8">
            <div className="flex flex-col">
                {pdfLogoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={pdfLogoUrl} alt="Company Logo" className="h-16 object-contain mb-4 w-auto self-start" />
                ) : (<h1 className="text-2xl font-bold mb-4">{branding?.appName}</h1>)}
                <div className="text-sm text-gray-600 space-y-1">
                    <p className="font-bold text-gray-900">{companySettings?.companyName}</p>
                    {companySettings?.address && <p>{companySettings.address}</p>}
                    {(companySettings?.city || companySettings?.country) && <p>{[companySettings?.city, companySettings?.country].filter(Boolean).join(", ")}</p>}
                    {companySettings?.phone && <p>Phone: {companySettings.phone}</p>}
                    {companySettings?.companyEmail && <p>Email: {companySettings.companyEmail}</p>}
                    {companySettings?.taxNumber && <p>TRN: {companySettings.taxNumber}</p>}
                </div>
            </div>

            <div className="text-right">
                <h1 className="text-4xl font-normal mb-4 text-black tracking-tight">QUOTATION</h1>
                <div className="text-sm space-y-2">
                    <div className="flex justify-end gap-4">
                        <span className="text-gray-600">Quote #:</span>
                        <span className="font-bold">{quote.quoteNumber}{quote.revision > 1 ? ` (Rev ${quote.revision})` : ""}</span>
                    </div>
                    <div className="flex justify-end gap-4">
                        <span className="text-gray-600">Date:</span>
                        <span className="font-medium">{fmtDate(quote.date) || "-"}</span>
                    </div>
                    {fmtDate(quote.validUntil) && (
                        <div className="flex justify-end gap-4">
                            <span className="text-gray-600">Valid Until:</span>
                            <span className="font-medium">{fmtDate(quote.validUntil)}</span>
                        </div>
                    )}
                    {quote.reference && (
                        <div className="flex justify-end gap-4">
                            <span className="text-gray-600">Reference:</span>
                            <span className="font-medium">{quote.reference}</span>
                        </div>
                    )}
                </div>
            </div>
        </div>

        {/* Quote For / Project */}
        <div className="flex justify-between mb-8 border-t border-b py-6 border-slate-200">
            <div className="w-1/2 space-y-1">
                <h3 className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-2">Quote For</h3>
                {quote.customer?.companyName && <p className="font-bold text-lg text-slate-900">{quote.customer.companyName}</p>}
                {quote.customer?.address && <p className="text-sm text-gray-600 whitespace-pre-line">{quote.customer.address}</p>}
                {quote.customer?.phone && (
                    <p className="text-sm text-gray-600">
                        Phone: {quote.customer.phoneCountryCode ? (quote.customer.phoneCountryCode.startsWith('+') ? '' : '+') + quote.customer.phoneCountryCode + ' ' : ''}{quote.customer.phone}
                    </p>
                )}
                {quote.customer?.email && <p className="text-sm text-gray-600">{quote.customer.email}</p>}
                {quote.customer?.trn && <p className="text-sm text-gray-600 font-medium">TRN: {quote.customer.trn}</p>}
            </div>
            <div className="w-1/2 flex flex-col items-end text-right">
                <h3 className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-2">Project Details</h3>
                <p className="font-medium text-slate-900">{quote.project?.name || "General"}</p>
                {quote.subject && <p className="text-sm text-gray-600">Subject: {quote.subject}</p>}
            </div>
        </div>

        {/* Items table */}
        <div className="mb-8">
            <table className="w-full text-sm">
                <thead>
                    <tr className="border-b-2 text-white" style={{ backgroundColor: tableHeaderBg, borderColor: tableHeaderBg }}>
                        <th className="py-2 text-left pl-4">Description</th>
                        <th className="py-2 text-center">Unit</th>
                        <th className="py-2 text-center">Qty</th>
                        <th className="py-2 text-right">Rate</th>
                        <th className="py-2 text-right">Disc.</th>
                        <th className="py-2 text-center">VAT%</th>
                        <th className="py-2 text-right pr-4">Line Total</th>
                    </tr>
                </thead>
                <tbody className="text-slate-700">
                    {(quote.items || []).map((item, index) => (
                        <tr key={index} className="border-b border-slate-100 last:border-0 align-top">
                            <td className="py-3 pr-4 pl-4 font-medium">
                                {item.description}
                                {item.showOperatorBreakdown && (
                                    <span className="text-gray-500 font-normal"> {item.operatorName ? `(Op: ${item.operatorName})` : "(with Operator)"}</span>
                                )}
                                {item.narration && (
                                    <div className="text-xs text-gray-500 italic mt-0.5">{item.narration}</div>
                                )}
                            </td>
                            <td className="py-3 text-center">{item.grouped ? "-" : item.displayUnit}</td>
                            <td className="py-3 text-center">{item.grouped ? "-" : Number(item.displayQuantity || 0).toFixed(2)}</td>
                            <td className="py-3 text-right">
                                {item.grouped ? "-" : (
                                    <span className="inline-flex flex-col items-end">
                                        <span className="inline-flex items-center gap-1"><CurrencySymbol symbol={currencySymbol} />{fmt(item.displayUnitPrice)}</span>
                                        {item.showOperatorBreakdown && (
                                            <span className="text-xs text-gray-500">+ Op: <CurrencySymbol symbol={currencySymbol} />{fmt(item.displayOperatorRate)}</span>
                                        )}
                                    </span>
                                )}
                            </td>
                            <td className="py-3 text-right">{Number(item.discountAmount || 0) > 0 ? `-${fmt(item.discountAmount)}` : "-"}</td>
                            <td className="py-3 text-center">{item.grouped ? "-" : `${Number(item.vatPercentage || 0).toFixed(1)}%`}</td>
                            <td className="py-3 text-right pr-4 font-semibold text-slate-900">
                                <span className="inline-flex items-center gap-1"><CurrencySymbol symbol={currencySymbol} />{fmt(item.lineTotal)}</span>
                            </td>
                        </tr>
                    ))}
                </tbody>
                <tfoot>
                    <tr className="border-t-2 border-slate-800">
                        <td colSpan={5}></td>
                        <td className="py-4 text-right font-bold text-slate-800">Subtotal</td>
                        <td className="py-4 text-right font-bold text-slate-900 pr-4">
                            <span className="inline-flex items-center gap-1"><CurrencySymbol symbol={currencySymbol} />{fmt(quoteSubtotalBeforeDiscount(quote))}</span>
                        </td>
                    </tr>
                    {Number(quote.discountAmount || 0) > 0 && (
                        <tr>
                            <td colSpan={5}></td>
                            <td className="py-2 text-right font-medium text-slate-600">
                                {quote.discountType === "PERCENT" ? `Discount (${Number(quote.discountValue || 0)}%)` : "Discount"}
                            </td>
                            <td className="py-2 text-right font-medium text-slate-900 pr-4">
                                <span className="inline-flex items-center gap-1">-<CurrencySymbol symbol={currencySymbol} />{fmt(quote.discountAmount)}</span>
                            </td>
                        </tr>
                    )}
                    {!!quote.vatEnabled && (
                        <tr>
                            <td colSpan={5}></td>
                            <td className="py-2 text-right font-medium text-slate-600">VAT</td>
                            <td className="py-2 text-right font-medium text-slate-900 pr-4">
                                <span className="inline-flex items-center gap-1"><CurrencySymbol symbol={currencySymbol} />{fmt(quote.vatTotal)}</span>
                            </td>
                        </tr>
                    )}
                    <tr>
                        <td colSpan={5}></td>
                        <td className="py-2 text-right font-bold text-lg text-slate-900 border-t border-slate-200">Total</td>
                        <td className="py-2 text-right font-bold text-lg text-slate-900 border-t border-slate-200 pr-4">
                            <span className="inline-flex items-center gap-1"><CurrencySymbol symbol={currencySymbol} />{fmt(quote.grandTotal)}</span>
                        </td>
                    </tr>
                </tfoot>
            </table>
        </div>

        {fmtDate(quote.validUntil) && (
            <p className="text-sm text-gray-500 italic mb-6">This quotation is valid until {fmtDate(quote.validUntil)}.</p>
        )}

        {/* Footer */}
        <div className="grid grid-cols-2 gap-8 text-sm mt-12 pt-8 border-t border-slate-200">
            <div>
                {quote.terms && (
                    <div className="mb-4">
                        <h4 className="font-bold text-slate-800 mb-2">Terms &amp; Conditions</h4>
                        <p className="text-gray-600 whitespace-pre-line">{quote.terms}</p>
                    </div>
                )}
            </div>
            <div className="text-right flex flex-col justify-end">
                <div className="h-16 border-b border-slate-300 mb-2 w-48 ml-auto"></div>
                <p className="font-medium text-slate-800">Authorized Signature</p>
                <p className="text-xs text-gray-500 mt-1">{companySettings?.companyName}</p>
            </div>
        </div>

        <div className="mt-12 text-center text-xs text-gray-400">
            <p>This quotation is subject to the terms and conditions stated above.</p>
        </div>
    </div>);
}
