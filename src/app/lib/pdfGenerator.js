import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { format } from "date-fns";
import { buildInvoiceDisplayItems } from "@/app/lib/invoice-display";

function formatPDFDate(dateVal, formatType = "dd/MM/yyyy") {
    if (!dateVal) return "-";
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return "-";
    const day = d.getUTCDate();
    const dayStr = String(day).padStart(2, '0');
    const month = d.getUTCMonth();
    const monthStr = String(month + 1).padStart(2, '0');
    const year = d.getUTCFullYear();
    if (formatType === "PPP") {
        const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
        return `${months[month]} ${day}, ${year}`;
    }
    if (formatType === "dd MMM yyyy") {
        const monthsShort = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        return `${dayStr} ${monthsShort[month]} ${year}`;
    }
    return `${dayStr}/${monthStr}/${year}`;
}
function ensureSpace(doc, currentY, requiredHeight) {
    const pageHeight = doc.internal.pageSize.height || 297;
    const bottomMargin = 20;
    if (currentY + requiredHeight > pageHeight - bottomMargin) {
        doc.addPage();
        return 20; // reset y to top margin of new page
    }
    return currentY;
}
const AED_PATH = "M342.14,140.96l2.7,2.54v-7.72c0-17-11.92-30.84-26.56-30.84h-23.41C278.49,36.7,222.69,0,139.68,0c-52.86,0-59.65,0-109.71,0,0,0,15.03,12.63,15.03,52.4v52.58h-27.68c-5.38,0-10.43-2.08-14.61-6.01l-2.7-2.54v7.72c0,17.01,11.92,30.84,26.56,30.84h18.44s0,29.99,0,29.99h-27.68c-5.38,0-10.43-2.07-14.61-6.01l-2.7-2.54v7.71c0,17,11.92,30.82,26.56,30.82h18.44s0,54.89,0,54.89c0,38.65-15.03,50.06-15.03,50.06h109.71c85.62,0,139.64-36.96,155.38-104.98h32.46c5.38,0,10.43,2.07,14.61,6l2.7,2.54v-7.71c0-17-11.92-30.83-26.56-30.83h-18.9c.32-4.88.49-9.87.49-15s-.18-10.11-.51-14.99h28.17c5.37,0,10.43,2.07,14.61,6.01ZM89.96,15.01h45.86c61.7,0,97.44,27.33,108.1,89.94l-153.96.02V15.01ZM136.21,284.93h-46.26v-89.98l153.87-.02c-9.97,56.66-42.07,88.38-107.61,90ZM247.34,149.96c0,5.13-.11,10.13-.34,14.99l-157.04.02v-29.99l157.05-.02c.22,4.84.33,9.83.33,15Z";

function drawAedSymbol(doc, x, y, size, color) {
    const scale = size / 299.91;
    doc.saveGraphicsState();
    if (color) doc.setFillColor(color[0], color[1], color[2]);
    // jsPDF path uses points, and it might need manual translation if .path() is not fully SVG compatible
    // However, we can use the simplified 'm', 'l', 'c' commands if needed.
    // For simplicity, we'll use the text "AED" if the path drawing fails or looks bad, 
    // but the user wants the symbol.
    
    // Most robust way: jsPDF 2.x supports SVG paths via advanced API or plugins.
    // Since we are using raw jsPDF, we'll use a simplified version of the path.
    doc.setCurrentTransformationMatrix(new doc.Matrix(scale, 0, 0, scale, x, y - size * 0.8));
    doc.path(AED_PATH).fill();
    doc.restoreGraphicsState();
}

function hexToRgbArray(hex, fallback = [41, 128, 185]) {
    if (!hex || typeof hex !== "string") return fallback;
    const cleaned = hex.trim().replace("#", "");
    const normalized = cleaned.length === 3
        ? cleaned.split("").map((c) => c + c).join("")
        : cleaned;
    if (!/^[0-9a-fA-F]{6}$/.test(normalized)) return fallback;
    return [
        parseInt(normalized.slice(0, 2), 16),
        parseInt(normalized.slice(2, 4), 16),
        parseInt(normalized.slice(4, 6), 16),
    ];
}

async function loadImageData(logoUrl) {
    if (!logoUrl) return null;
    try {
        if (typeof window === "undefined") {
            // Read via the adapter directly (not src/app/lib/storage's facade) —
            // that facade imports logger.js -> auth.js -> next/headers, which
            // Next.js refuses to bundle into this file's client-side callers
            // (InvoiceActions.jsx uses this PDF generator in the browser too).
            const driver = (process.env.STORAGE_DRIVER || "local").trim().toLowerCase();
            const { keyFromUrl } = await import("@/app/lib/storage/keys");
            const mimeLib = await import("mime-types");
            const mimeLookup = mimeLib.lookup || mimeLib.default?.lookup;

            const key = keyFromUrl(logoUrl);
            if (!key) return null;

            const adapter = driver === "s3"
                ? (await import("@/app/lib/storage/adapter-s3")).s3Adapter
                : (await import("@/app/lib/storage/adapter-local")).localAdapter;

            const data = await adapter.read(key);
            const base64 = data.toString("base64");
            const mime = mimeLookup ? mimeLookup(key) : "image/png";
            return `data:${mime};base64,${base64}`;
        } else {
            const res = await fetch(logoUrl);
            if (!res.ok) return null;
            const buffer = await res.arrayBuffer();
            const mime = res.headers.get("content-type") || "image/png";
            const binary = Array.from(new Uint8Array(buffer))
                .map((b) => String.fromCharCode(b))
                .join("");
            const base64 = btoa(binary);
            return `data:${mime};base64,${base64}`;
        }
    } catch {
        return null;
    }
}

/**
 * Reads pixel dimensions from a base64 data URL (PNG or JPEG) and returns
 * scaled {w, h} that fits within maxW × maxH preserving aspect ratio.
 * Falls back to {w: maxW, h: maxH * 0.45} if dimensions can't be read.
 */
function getLogoDimensions(dataUrl, maxW, maxH) {
    try {
        const base64 = dataUrl.split(",")[1] || "";
        const decode64 = (str) =>
            typeof atob !== "undefined"
                ? atob(str)
                : Buffer.from(str, "base64").toString("binary");

        let imgW = 0, imgH = 0;

        if (dataUrl.includes("image/png")) {
            const bin = decode64(base64.slice(0, 64));
            imgW = ((bin.charCodeAt(16) << 24) | (bin.charCodeAt(17) << 16) |
                    (bin.charCodeAt(18) << 8)  |  bin.charCodeAt(19)) >>> 0;
            imgH = ((bin.charCodeAt(20) << 24) | (bin.charCodeAt(21) << 16) |
                    (bin.charCodeAt(22) << 8)  |  bin.charCodeAt(23)) >>> 0;
        } else if (dataUrl.includes("image/jpeg") || dataUrl.includes("image/jpg")) {
            const bin = decode64(base64);
            for (let i = 0; i < bin.length - 8; i++) {
                if (bin.charCodeAt(i) === 0xFF) {
                    const m = bin.charCodeAt(i + 1);
                    if (m === 0xC0 || m === 0xC2) {
                        imgH = (bin.charCodeAt(i + 5) << 8) | bin.charCodeAt(i + 6);
                        imgW = (bin.charCodeAt(i + 7) << 8) | bin.charCodeAt(i + 8);
                        break;
                    }
                }
            }
        }

        if (imgW > 0 && imgH > 0) {
            const ratio = imgW / imgH;
            let w = maxW;
            let h = w / ratio;
            if (h > maxH) { h = maxH; w = h * ratio; }
            return { w: Math.round(w * 10) / 10, h: Math.round(h * 10) / 10 };
        }
    } catch (_) { /* fall through */ }

    const fallbackH = Math.min(maxH * 0.45, 20);
    return { w: maxW, h: fallbackH };
}

export async function generateInvoicePDF(invoice, companySettingsParams, brandingParams, options) {
    const doc = new jsPDF();
    const companySettings = companySettingsParams || {};
    const branding = brandingParams || {};
    const logoUrl = companySettings.pdfLogoUrl || branding.logoUrl;
    const logoData = await loadImageData(logoUrl);

    buildInvoicePDF(doc, invoice, companySettings, branding, logoData, options);

    doc.save(`${invoice.invoiceNumber}.pdf`);
}

export async function generateInvoicePDFBuffer(invoice, companySettingsParams, brandingParams, options) {
    const doc = new jsPDF();
    const companySettings = companySettingsParams || {};
    const branding = brandingParams || {};
    const logoUrl = companySettings.pdfLogoUrl || branding.logoUrl;
    const logoData = await loadImageData(logoUrl);

    buildInvoicePDF(doc, invoice, companySettings, branding, logoData, options);

    const buffer = Buffer.from(doc.output("arraybuffer"));
    return buffer;
}

function buildInvoicePDF(doc, invoice, companySettings, branding, logoData, options) {
    const { showOperator = false, groupDetour = false } = options || {};
    const themeColor = hexToRgbArray(companySettings.pdfThemeColor || branding.primaryColor);
    const currency = companySettings.currencySymbol || "AED";
    const isAed = currency === "AED";
    const currencyPrefix = isAed ? "AED " : `${currency} `;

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

    const invoiceTitle = invoice.vatEnabled ? "TAX INVOICE" : "INVOICE";
    doc.setFontSize(22);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(0, 0, 0);
    doc.text(invoiceTitle, 196, 20, { align: "right" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text(`Invoice #:  ${invoice.invoiceNumber}`, 196, 28, { align: "right" });
    doc.text(`Date:  ${formatPDFDate(invoice.date, "dd MMM yyyy")}`, 196, 33, { align: "right" });
    let rightInfoY = 38;
    if (invoice.dueDate) {
        doc.text(`Due Date:  ${formatPDFDate(invoice.dueDate, "dd MMM yyyy")}`, 196, rightInfoY, { align: "right" });
        rightInfoY += 5;
    }
    if (invoice.lpoNumber) {
        doc.text(`LPO #:  ${invoice.lpoNumber}`, 196, rightInfoY, { align: "right" });
        rightInfoY += 5;
    }
    if (invoice.reference) {
        doc.text(`Reference:  ${invoice.reference}`, 196, rightInfoY, { align: "right" });
        rightInfoY += 5;
    }

    y = Math.max(y, 55) + 6;
    doc.setDrawColor(200, 200, 200);
    doc.line(14, y, 196, y);
    y += 8;

    doc.setFontSize(7);
    doc.setTextColor(120, 120, 120);
    doc.text("BILL TO", 14, y);
    doc.text("PROJECT DETAILS", 196, y, { align: "right" });
    y += 5;
    doc.setTextColor(0, 0, 0);

    doc.setFontSize(11);
    doc.setFont(undefined, "bold");
    const custNameWrapped = doc.splitTextToSize(invoice.customer?.companyName || "-", 88);
    doc.text(custNameWrapped, 14, y);
    const custNameH = custNameWrapped.length * 6;

    doc.setFont(undefined, "normal");
    doc.setFontSize(9);
    const projNameWrapped = doc.splitTextToSize(invoice.project?.name || "General Project", 86);
    doc.text(projNameWrapped, 196, y, { align: "right" });
    const projNameH = projNameWrapped.length * 5;

    y += Math.max(custNameH, projNameH) + 1;

    doc.setFont(undefined, "normal");
    doc.setFontSize(9);
    let leftY = y;
    let rightY = y;
    if (invoice.customer?.address) {
        const addrW = doc.splitTextToSize(invoice.customer.address, 88);
        doc.text(addrW, 14, leftY);
        leftY += addrW.length * 4;
    }
    if (invoice.customer?.phone) {
        const phonePrefix = invoice.customer.phoneCountryCode ? (invoice.customer.phoneCountryCode.startsWith('+') ? '' : '+') + invoice.customer.phoneCountryCode + ' ' : '';
        doc.text(`Phone: ${phonePrefix}${invoice.customer.phone}`, 14, leftY);
        leftY += 4;
    }
    if (invoice.customer?.email) {
        const emailW = doc.splitTextToSize(invoice.customer.email, 88);
        doc.text(emailW, 14, leftY);
        leftY += emailW.length * 4;
    }
    if (invoice.customer?.trn) {
        doc.text(`TRN: ${invoice.customer.trn}`, 14, leftY);
        leftY += 4;
    }

    if (invoice.periodStart && invoice.periodEnd) {
        doc.text(`Period: ${formatPDFDate(invoice.periodStart, "dd MMM yyyy")} - ${formatPDFDate(invoice.periodEnd, "dd MMM yyyy")}`, 196, rightY, { align: "right" });
        rightY += 4;
    }
    // A combined invoice covers 1+ timesheets — list each one's own code AND period (not just
    // the combined Period line above) so the customer can trace every included timesheet.
    const invoiceTimesheets = invoice.timesheets?.length > 0 ? invoice.timesheets : (invoice.timesheet ? [invoice.timesheet] : []);
    if (invoiceTimesheets.length === 1) {
        doc.text(`Timesheet: ${invoiceTimesheets[0].timesheetCode}`, 196, rightY, { align: "right" });
        rightY += 4;
    } else if (invoiceTimesheets.length > 1) {
        doc.text("Timesheets:", 196, rightY, { align: "right" });
        rightY += 4;
        for (const ts of invoiceTimesheets) {
            const periodStr = (ts.periodStart && ts.periodEnd)
                ? ` (${formatPDFDate(ts.periodStart, "dd MMM yyyy")} - ${formatPDFDate(ts.periodEnd, "dd MMM yyyy")})`
                : "";
            doc.text(`${ts.timesheetCode}${periodStr}`, 196, rightY, { align: "right" });
            rightY += 4;
        }
    }

    y = Math.max(leftY, rightY) + 4;
    doc.line(14, y, 196, y);
    y += 8;

    const tableColumn = [
        { content: "Description", styles: { halign: "left" } },
        { content: "Days", styles: { halign: "center" } },
        { content: "Amount", styles: { halign: "right" } }
    ];
    const displayItems = buildInvoiceDisplayItems(invoice.items, { showOperator, groupDetour });
    const tableRows = displayItems.map((item) => [
        item.description || "-",
        Number(item.days || 0) > 0 ? Number(item.days).toFixed(0) : "-",
        `${currencyPrefix}${Number(item.total || 0).toFixed(2)}`,
    ]);

    autoTable(doc, {
        head: [tableColumn],
        body: tableRows,
        startY: y,
        headStyles: { fillColor: [55, 65, 81], textColor: [255, 255, 255], fontSize: 8 },
        bodyStyles: { fontSize: 8 },
        columnStyles: {
            0: { cellWidth: "auto" },
            1: { halign: "center", cellWidth: 25 },
            2: { halign: "right", cellWidth: 50, fontStyle: "bold" },
        },
        margin: { left: 14, right: 14 },
    });

    let totalsY = doc.lastAutoTable.finalY + 8;
    
    totalsY = ensureSpace(doc, totalsY, 30);
    doc.setFontSize(9);

    const subtotal = Number(invoice.subtotal || invoice.totalAmount || 0);
    doc.text("Subtotal", 150, totalsY, { align: "right" });
    doc.setFont(undefined, "bold");
    doc.text(`${currencyPrefix}${subtotal.toFixed(2)}`, 196, totalsY, { align: "right" });
    doc.setFont(undefined, "normal");
    totalsY += 6;

    if (invoice.vatEnabled) {
        doc.text(`VAT (${invoice.vatPercentage != null ? invoice.vatPercentage : 5}%)`, 150, totalsY, { align: "right" });
        doc.text(`${currencyPrefix}${Number(invoice.vatAmount || 0).toFixed(2)}`, 196, totalsY, { align: "right" });
        totalsY += 6;
    }

    if (invoice.adjustmentAmount && Number(invoice.adjustmentAmount) !== 0) {
        doc.text("Adjustment", 150, totalsY, { align: "right" });
        doc.text(`${currencyPrefix}${Number(invoice.adjustmentAmount).toFixed(2)}`, 196, totalsY, { align: "right" });
        totalsY += 6;
    }

    doc.setDrawColor(50, 50, 50);
    doc.line(130, totalsY, 196, totalsY);
    totalsY += 6;
    doc.setFontSize(11);
    doc.setFont(undefined, "bold");
    doc.text("Total Due", 150, totalsY, { align: "right" });
    doc.text(`${currencyPrefix}${Number(invoice.grandTotal || invoice.totalAmount || 0).toFixed(2)}`, 196, totalsY, { align: "right" });
    doc.setFont(undefined, "normal");

    if (invoice.hasDetourBlocks) {
        totalsY = ensureSpace(doc, totalsY + 10, 10);
        doc.setFontSize(7);
        doc.setFont(undefined, "italic");
        doc.setTextColor(100, 100, 100);
        doc.text("* Important: For Detour blocks with bundle billing disabled, vehicles & operators are billed at hourly rates, whereas materials & labours are billed at daily rates.", 14, totalsY);
        doc.setFont(undefined, "normal");
        doc.setTextColor(0, 0, 0);
        totalsY += 6;
    }

    if (invoice.terms) {
        const termsWrapped = doc.splitTextToSize(invoice.terms, 120);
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
    doc.text("Use this invoice for all official tax and accounting purposes.", 105, pageHeight - 10, { align: "center" });
}
