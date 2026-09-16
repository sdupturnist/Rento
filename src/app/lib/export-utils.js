import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { format } from "date-fns";
import { loadImageData, getLogoDimensions } from "@/app/lib/pdf-common";

const LOGO_MAX_W = 26;
const LOGO_MAX_H = 13;

/**
 * Resolves this instance's PDF logo (if any) as a ready-to-embed data URL.
 * Self-contained fetch of the public branding endpoint — report pages don't
 * need to thread logo/branding props through every call site, same pattern
 * timesheet-pdf.js already uses for its own self-fetch.
 */
async function loadReportLogo() {
    try {
        const res = await fetch("/api/settings/branding");
        if (!res.ok) return null;
        const branding = await res.json();
        if (!branding?.logoUrl) return null;
        return await loadImageData(branding.logoUrl);
    } catch {
        return null;
    }
}

/**
 * Draws the report title top-left (unchanged position) and, if this
 * instance has a logo, places it top-right on the same header band.
 */
function drawReportHeader(doc, title, marginLeft, marginRight, pageWidth, logoData) {
    doc.setFontSize(16);
    doc.setFont("helvetica", "bold");
    doc.text(title, marginLeft, 15);
    doc.setFont("helvetica", "normal");
    if (logoData) {
        const { w, h } = getLogoDimensions(logoData, LOGO_MAX_W, LOGO_MAX_H);
        doc.addImage(logoData, pageWidth - marginRight - w, 6, w, h);
    }
}

/**
 * Generate and download a PDF report
 * @param title - Report title
 * @param headers - Array of column headers
 * @param data - Array of data rows (arrays matching header order)
 * @param filename - Output filename (without extension)
 */
export async function generateReportPDF(title, headers, data, filename) {
    const doc = new jsPDF({
        orientation: headers.length > 6 ? "landscape" : "portrait",
        unit: "mm",
        format: "a4",
    });
    const logoData = await loadReportLogo();
    // Add title (and logo, if this instance has one)
    drawReportHeader(doc, title, 14, 14, doc.internal.pageSize.getWidth(), logoData);
    // Add generation date
    doc.setFontSize(10);
    doc.text(`Generated: ${format(new Date(), "dd MMM yyyy HH:mm")}`, 14, 22);
    // Add table
    autoTable(doc, {
        head: [headers],
        body: data,
        startY: 28,
        styles: {
            fontSize: 8,
            cellPadding: 2,
        },
        headStyles: {
            fillColor: [71, 85, 105], // slate-600
            textColor: [255, 255, 255],
            fontStyle: "bold",
        },
        alternateRowStyles: {
            fillColor: [248, 250, 252], // slate-50
        },
        margin: { top: 28, left: 14, right: 14 },
    });
    // Add page numbers
    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.text(`Page ${i} of ${pageCount}`, doc.internal.pageSize.getWidth() / 2, doc.internal.pageSize.getHeight() - 10, { align: "center" });
    }
    // Download
    doc.save(`${filename}.pdf`);
}
/**
 * Generate and download an Excel report
 * @param title - Report title
 * @param headers - Array of column headers
 * @param data - Array of data rows (arrays matching header order)
 * @param filename - Output filename (without extension)
 */
export function generateReportExcel(title, headers, data, filename) {
    // Create workbook and worksheet
    const wb = XLSX.utils.book_new();
    // Add title row and empty row
    const wsData = [
        [title],
        [`Generated: ${format(new Date(), "dd MMM yyyy HH:mm")}`],
        [],
        headers,
        ...data,
    ];
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    // Set column widths
    const colWidths = headers.map((header, idx) => {
        const maxLength = Math.max(header.length, ...data.map((row) => String(row[idx] || "").length));
        return { wch: Math.min(maxLength + 2, 50) };
    });
    ws["!cols"] = colWidths;
    // Style title row (bold, larger font)
    if (ws["A1"]) {
        ws["A1"].s = {
            font: { bold: true, sz: 14 },
        };
    }
    // Style header row (bold, background color)
    headers.forEach((_, idx) => {
        const cellRef = XLSX.utils.encode_cell({ r: 3, c: idx });
        if (ws[cellRef]) {
            ws[cellRef].s = {
                font: { bold: true },
                fill: { fgColor: { rgb: "475569" } },
                alignment: { horizontal: "center" },
            };
        }
    });
    // Add worksheet to workbook
    XLSX.utils.book_append_sheet(wb, ws, "Report");
    // Download
    XLSX.writeFile(wb, `${filename}.xlsx`);
}
/**
 * Generate and download a PDF report with multiple tables/sections.
 * @param title - Report title
 * @param sections - Array of { heading, headers, rows }. Sections with no rows are skipped.
 * @param filename - Output filename (without extension)
 */
export async function generateMultiTableReportPDF(title, sections, filename) {
    const doc = new jsPDF({
        orientation: "landscape",
        unit: "mm",
        format: "a4",
    });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginLeft = 14;
    const marginRight = 14;

    const logoData = await loadReportLogo();
    drawReportHeader(doc, title, marginLeft, marginRight, pageWidth, logoData);
    doc.setFontSize(10);
    doc.text(`Generated: ${format(new Date(), "dd MMM yyyy HH:mm")}`, marginLeft, 22);

    let currentY = 28;

    sections.forEach((section) => {
        if (!section.rows || section.rows.length === 0) return;

        if (currentY > pageHeight - 40) {
            doc.addPage();
            currentY = 20;
        }

        doc.setFontSize(12);
        doc.setFont("helvetica", "bold");
        const headingText = section.heading === "Summary" ? section.heading : `${section.heading} (${section.rows.length})`;
        doc.text(headingText, marginLeft, currentY);
        currentY += 4;

        autoTable(doc, {
            head: [section.headers],
            body: section.rows,
            startY: currentY,
            styles: {
                fontSize: 7,
                cellPadding: 1.5,
            },
            headStyles: {
                fillColor: [71, 85, 105], // slate-600
                textColor: [255, 255, 255],
                fontStyle: "bold",
            },
            alternateRowStyles: {
                fillColor: [248, 250, 252], // slate-50
            },
            margin: { left: marginLeft, right: marginRight },
        });

        currentY = doc.lastAutoTable.finalY + 10;
    });

    // Add page numbers
    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.setFont("helvetica", "normal");
        doc.text(`Page ${i} of ${pageCount}`, pageWidth / 2, pageHeight - 10, { align: "center" });
    }

    doc.save(`${filename}.pdf`);
}

/**
 * Generate and download an Excel report with one sheet per section.
 * @param title - Report title (used as a header row inside each sheet)
 * @param sections - Array of { heading, headers, rows }. Sections with no rows are skipped.
 * @param filename - Output filename (without extension)
 */
export function generateMultiSheetReportExcel(title, sections, filename) {
    const wb = XLSX.utils.book_new();
    const usedNames = new Set();

    sections.forEach((section) => {
        if (!section.rows || section.rows.length === 0) return;

        const wsData = [
            [title],
            [section.heading],
            [`Generated: ${format(new Date(), "dd MMM yyyy HH:mm")}`],
            [],
            section.headers,
            ...section.rows,
        ];
        const ws = XLSX.utils.aoa_to_sheet(wsData);

        const colWidths = section.headers.map((header, idx) => {
            const maxLength = Math.max(header.length, ...section.rows.map((row) => String(row[idx] || "").length));
            return { wch: Math.min(maxLength + 2, 50) };
        });
        ws["!cols"] = colWidths;

        if (ws["A1"]) ws["A1"].s = { font: { bold: true, sz: 14 } };
        if (ws["A2"]) ws["A2"].s = { font: { bold: true, sz: 12 } };
        section.headers.forEach((_, idx) => {
            const cellRef = XLSX.utils.encode_cell({ r: 4, c: idx });
            if (ws[cellRef]) {
                ws[cellRef].s = {
                    font: { bold: true },
                    fill: { fgColor: { rgb: "475569" } },
                    alignment: { horizontal: "center" },
                };
            }
        });

        // Sheet names must be <=31 chars and unique within the workbook
        let sheetName = section.heading.slice(0, 31);
        let suffix = 1;
        while (usedNames.has(sheetName)) {
            sheetName = `${section.heading.slice(0, 28)}_${++suffix}`;
        }
        usedNames.add(sheetName);

        XLSX.utils.book_append_sheet(wb, ws, sheetName);
    });

    XLSX.writeFile(wb, `${filename}.xlsx`);
}

/**
 * Format data for export based on report type
 * Helper to convert objects to arrays matching header order
 */
export function formatDataForExport(data, columns) {
    const headers = columns.map((col) => col.header);
    const rows = data.map((item) => columns.map((col) => {
        const value = item[col.key];
        return col.format ? col.format(value) : value;
    }));
    return { headers, rows };
}
