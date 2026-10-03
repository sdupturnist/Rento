import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { buildQuoteDisplayItems } from "@/app/lib/quote-display";
import { quoteSubtotalBeforeDiscount } from "@/app/lib/quote-helpers";
import { formatPDFDate, ensureSpace, loadImageData, getLogoDimensions } from "@/app/lib/pdf-common";

/**
 * Quote PDF generator. Same jsPDF + jspdf-autotable approach and layout language
 * as pdfGenerator.js (the invoice PDF), but the items table is wider — a quote
 * has to show its workings (unit, qty, rate, discount, VAT%) rather than just a
 * days-and-total column, because the customer is deciding whether to accept it.
 *
 * Both entry points take a single `options` OBJECT ({ showOperator, groupDetour,
 * showInDays, showNarration }), not positional booleans — deliberately, because
 * timesheet-pdf.js's positional triple meant every new flag required touching
 * every call site, and three of its five server call sites still silently drop
 * flags today. Pass persisted flags through at every call site here from day one.
 */
export async function generateQuotePDF(quote, companySettingsParams, brandingParams, options) {
    const doc = new jsPDF();
    const companySettings = companySettingsParams || {};
    const branding = brandingParams || {};
    const logoUrl = companySettings.pdfLogoUrl || branding.logoUrl;
    const logoData = await loadImageData(logoUrl);

    buildQuotePDF(doc, quote, companySettings, branding, logoData, options);

    doc.save(`${quote.quoteNumber}.pdf`);
}

export async function generateQuotePDFBuffer(quote, companySettingsParams, brandingParams, options) {
    const doc = new jsPDF();
    const companySettings = companySettingsParams || {};
    const branding = brandingParams || {};
    const logoUrl = companySettings.pdfLogoUrl || branding.logoUrl;
    const logoData = await loadImageData(logoUrl);

    buildQuotePDF(doc, quote, companySettings, branding, logoData, options);

    return Buffer.from(doc.output("arraybuffer"));
}

function buildQuotePDF(doc, quote, companySettings, branding, logoData, options) {
    const { showOperator = true, groupDetour = false, showInDays = false, showNarration = true } = options || {};
    const currency = companySettings.currencySymbol || "AED";
    const isAed = currency === "AED";
    const currencyPrefix = isAed ? "AED " : `${currency} `;
    const fullDayHours = Number(quote.fullDayHoursSnapshot || companySettings.fullDayHours || 8);

    let y = 14;

    const LOGO_MAX_W = 35;
    const LOGO_MAX_H = 20;
    if (logoData) {
        const { w: lw, h: lh } = getLogoDimensions(logoData, LOGO_MAX_W, LOGO_MAX_H);
        doc.addImage(logoData, "PNG", 14, y, lw, lh);
        y += lh + 8;
    }

    doc.setFontSize(11);
    doc.setFont(undefined, "bold");
    const compNameWrapped = doc.splitTextToSize(companySettings.companyName || branding.appName || "Company", 100);
    doc.text(compNameWrapped, 14, y);
    y += compNameWrapped.length * 5;
    doc.setFont(undefined, "normal");
    doc.setFontSize(9);
    if (companySettings.address) {
        const addrW = doc.splitTextToSize(companySettings.address, 100);
        doc.text(addrW, 14, y);
        y += addrW.length * 4;
    }
    const cityCountry = [companySettings.city, companySettings.country].filter(Boolean).join(", ");
    if (cityCountry) { doc.text(cityCountry, 14, y); y += 4; }
    if (companySettings.phone) { doc.text(`Phone: ${companySettings.phone}`, 14, y); y += 4; }
    if (companySettings.companyEmail || companySettings.email) { doc.text(`Email: ${companySettings.companyEmail || companySettings.email}`, 14, y); y += 4; }
    if (companySettings.taxNumber) { doc.text(`TRN: ${companySettings.taxNumber}`, 14, y); y += 4; }

    doc.setFontSize(22);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(0, 0, 0);
    doc.text("QUOTATION", 196, 20, { align: "right" });
    doc.setFontSize(9);
    doc.text(`Quote #:  ${quote.quoteNumber}${quote.revision > 1 ? ` (Rev ${quote.revision})` : ""}`, 196, 28, { align: "right" });
    doc.text(`Date:  ${formatPDFDate(quote.date, "dd MMM yyyy")}`, 196, 33, { align: "right" });
    let rightInfoY = 38;
    if (quote.validUntil) {
        doc.text(`Valid Until:  ${formatPDFDate(quote.validUntil, "dd MMM yyyy")}`, 196, rightInfoY, { align: "right" });
        rightInfoY += 5;
    }
    if (quote.reference) {
        doc.text(`Reference:  ${quote.reference}`, 196, rightInfoY, { align: "right" });
        rightInfoY += 5;
    }

    y = Math.max(y, 55) + 6;
    doc.setDrawColor(200, 200, 200);
    doc.line(14, y, 196, y);
    y += 8;

    doc.setFontSize(7);
    doc.setTextColor(120, 120, 120);
    doc.text("QUOTE FOR", 14, y);
    doc.text("PROJECT DETAILS", 196, y, { align: "right" });
    y += 5;
    doc.setTextColor(0, 0, 0);

    doc.setFontSize(11);
    doc.setFont(undefined, "bold");
    const custNameWrapped = doc.splitTextToSize(quote.customer?.companyName || "-", 88);
    doc.text(custNameWrapped, 14, y);
    const custNameH = custNameWrapped.length * 6;

    doc.setFont(undefined, "normal");
    doc.setFontSize(9);
    const projNameWrapped = doc.splitTextToSize(quote.project?.name || "General", 86);
    doc.text(projNameWrapped, 196, y, { align: "right" });
    const projNameH = projNameWrapped.length * 5;

    y += Math.max(custNameH, projNameH) + 1;

    doc.setFont(undefined, "normal");
    doc.setFontSize(9);
    let leftY = y;
    let rightY = y;
    if (quote.customer?.address) {
        const addrW = doc.splitTextToSize(quote.customer.address, 88);
        doc.text(addrW, 14, leftY);
        leftY += addrW.length * 4;
    }
    if (quote.customer?.phone) {
        const phonePrefix = quote.customer.phoneCountryCode ? (quote.customer.phoneCountryCode.startsWith("+") ? "" : "+") + quote.customer.phoneCountryCode + " " : "";
        doc.text(`Phone: ${phonePrefix}${quote.customer.phone}`, 14, leftY);
        leftY += 4;
    }
    if (quote.customer?.email) {
        const emailW = doc.splitTextToSize(quote.customer.email, 88);
        doc.text(emailW, 14, leftY);
        leftY += emailW.length * 4;
    }
    if (quote.customer?.trn) {
        doc.text(`TRN: ${quote.customer.trn}`, 14, leftY);
        leftY += 4;
    }
    if (quote.subject) {
        const subjW = doc.splitTextToSize(`Subject: ${quote.subject}`, 86);
        doc.text(subjW, 196, rightY, { align: "right" });
        rightY += subjW.length * 4;
    }

    y = Math.max(leftY, rightY) + 4;
    doc.line(14, y, 196, y);
    y += 8;

    const displayItems = buildQuoteDisplayItems(quote.items, { showOperator, groupDetour, showInDays, showNarration, fullDayHours });

    const tableColumn = [
        { content: "Description", styles: { halign: "left" } },
        { content: "Unit", styles: { halign: "center" } },
        { content: "Qty", styles: { halign: "center" } },
        { content: "Rate", styles: { halign: "right" } },
        { content: "Disc.", styles: { halign: "right" } },
        { content: "VAT%", styles: { halign: "center" } },
        { content: "Line Total", styles: { halign: "right" } },
    ];

    const tableRows = displayItems.map((item) => {
        let description = item.description || "-";
        if (item.showOperatorBreakdown) {
            const opLabel = item.operatorName ? ` (Op: ${item.operatorName})` : " (with Operator)";
            description += opLabel;
        }
        // narration is already stripped by buildQuoteDisplayItems when showNarration
        // is false — trust the transformed item, don't re-check the flag here (that
        // duplication is exactly what let the on-screen template's copy of this
        // check silently drift out of sync with the toggle).
        if (item.narration) {
            description += `\n${item.narration}`;
        }

        const rateCell = item.grouped ? "-"
            : item.showOperatorBreakdown
                ? `${currencyPrefix}${Number(item.displayUnitPrice || 0).toFixed(2)}\n+ Op: ${currencyPrefix}${Number(item.displayOperatorRate || 0).toFixed(2)}`
                : `${currencyPrefix}${Number(item.displayUnitPrice || 0).toFixed(2)}`;

        const discountCell = Number(item.discountAmount || 0) > 0 ? `-${currencyPrefix}${Number(item.discountAmount).toFixed(2)}` : "-";

        return [
            description,
            item.grouped ? "-" : item.displayUnit,
            item.grouped ? "-" : Number(item.displayQuantity || 0).toFixed(2),
            rateCell,
            discountCell,
            item.grouped ? "-" : `${Number(item.vatPercentage || 0).toFixed(1)}%`,
            `${currencyPrefix}${Number(item.lineTotal || 0).toFixed(2)}`,
        ];
    });

    autoTable(doc, {
        head: [tableColumn],
        body: tableRows,
        startY: y,
        headStyles: { fillColor: [55, 65, 81], textColor: [255, 255, 255], fontSize: 8 },
        bodyStyles: { fontSize: 8 },
        styles: { overflow: "linebreak" },
        columnStyles: {
            0: { cellWidth: "auto" },
            1: { halign: "center", cellWidth: 14 },
            2: { halign: "center", cellWidth: 16 },
            3: { halign: "right", cellWidth: 30 },
            4: { halign: "right", cellWidth: 20 },
            5: { halign: "center", cellWidth: 14 },
            6: { halign: "right", cellWidth: 28, fontStyle: "bold" },
        },
        margin: { left: 14, right: 14 },
    });

    let totalsY = doc.lastAutoTable.finalY + 8;
    totalsY = ensureSpace(doc, totalsY, 34);
    doc.setFontSize(9);

    doc.text("Subtotal", 150, totalsY, { align: "right" });
    doc.setFont(undefined, "bold");
    // Printed above the Discount row, so it must be the PRE-discount subtotal (stored subtotal is post-discount).
    doc.text(`${currencyPrefix}${quoteSubtotalBeforeDiscount(quote).toFixed(2)}`, 196, totalsY, { align: "right" });
    doc.setFont(undefined, "normal");
    totalsY += 6;

    if (Number(quote.discountAmount || 0) > 0) {
        const discLabel = quote.discountType === "PERCENT" ? `Discount (${Number(quote.discountValue || 0)}%)` : "Discount";
        doc.text(discLabel, 150, totalsY, { align: "right" });
        doc.text(`-${currencyPrefix}${Number(quote.discountAmount).toFixed(2)}`, 196, totalsY, { align: "right" });
        totalsY += 6;
    }

    if (quote.vatEnabled) {
        doc.text("VAT", 150, totalsY, { align: "right" });
        doc.text(`${currencyPrefix}${Number(quote.vatTotal || 0).toFixed(2)}`, 196, totalsY, { align: "right" });
        totalsY += 6;
    }

    doc.setDrawColor(50, 50, 50);
    doc.line(130, totalsY, 196, totalsY);
    totalsY += 6;
    doc.setFontSize(11);
    doc.setFont(undefined, "bold");
    doc.text("Total", 150, totalsY, { align: "right" });
    doc.text(`${currencyPrefix}${Number(quote.grandTotal || 0).toFixed(2)}`, 196, totalsY, { align: "right" });
    doc.setFont(undefined, "normal");

    if (quote.validUntil) {
        totalsY = ensureSpace(doc, totalsY + 10, 8);
        doc.setFontSize(8);
        doc.setFont(undefined, "italic");
        doc.setTextColor(100, 100, 100);
        doc.text(`This quotation is valid until ${formatPDFDate(quote.validUntil, "dd MMM yyyy")}.`, 14, totalsY);
        doc.setFont(undefined, "normal");
        doc.setTextColor(0, 0, 0);
        totalsY += 6;
    }

    if (quote.terms) {
        const termsWrapped = doc.splitTextToSize(quote.terms, 120);
        const termsHeight = 15 + termsWrapped.length * 4;
        totalsY = ensureSpace(doc, totalsY + 8, termsHeight);

        doc.setDrawColor(200, 200, 200);
        doc.line(14, totalsY, 196, totalsY);
        totalsY += 8;
        doc.setFontSize(9);
        doc.setFont(undefined, "bold");
        doc.text("Terms & Conditions", 14, totalsY);
        doc.setFont(undefined, "normal");
        totalsY += 5;
        doc.setFontSize(8);
        doc.text(termsWrapped, 14, totalsY);
        totalsY += termsWrapped.length * 4 + 4;
    }

    totalsY = ensureSpace(doc, totalsY + 12, 25);
    const sigY = totalsY;
    doc.line(140, sigY + 10, 196, sigY + 10);
    doc.setFontSize(8);
    doc.text("Authorized Signature", 168, sigY + 15, { align: "center" });
    doc.text(companySettings.companyName || "", 168, sigY + 19, { align: "center" });

    const pageHeight = doc.internal.pageSize.height;
    doc.setFontSize(7);
    doc.setTextColor(150, 150, 150);
    doc.text("This quotation is subject to the terms and conditions stated above.", 105, pageHeight - 10, { align: "center" });
}
