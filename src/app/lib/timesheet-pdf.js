import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { format } from "date-fns";
import { extractShiftLabel } from "@/app/lib/shift-utils";
import { bundlePackageLabel } from "@/app/lib/bundle-label";

function formatPDFDate(dateVal, formatType = "dd/MM/yyyy") {
    if (!dateVal) return "-";
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return "-";
    const day = d.getDate();
    const dayStr = String(day).padStart(2, '0');
    const month = d.getMonth();
    const monthStr = String(month + 1).padStart(2, '0');
    const year = d.getFullYear();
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
    if (!logoUrl)
        return null;
    try {
        if (typeof window === "undefined") {
            // Read via the adapter directly (not src/app/lib/storage's facade) —
            // that facade imports logger.js -> auth.js -> next/headers, which
            // Next.js refuses to bundle into this file's client-side callers
            // (TimesheetDetail.jsx uses generateTimesheetPDF() in the browser too).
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
        }
        else {
            const res = await fetch(logoUrl);
            if (!res.ok)
                return null;
            const buffer = await res.arrayBuffer();
            const mime = res.headers.get("content-type") || "image/png";
            const binary = Array.from(new Uint8Array(buffer))
                .map((b) => String.fromCharCode(b))
                .join("");
            const base64 = btoa(binary);
            return `data:${mime};base64,${base64}`;
        }
    }
    catch {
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

    // Fallback: landscape assumption
    const fallbackH = Math.min(maxH * 0.45, 20);
    return { w: maxW, h: fallbackH };
}

/**
 * A VEHICLE line and its paired OPERATOR line share a date+vehicleId — that
 * pairing key must also include assignmentBlockId, otherwise two timed
 * shifts for the same vehicle on the same date (a real possibility now that
 * shift support allows it) collide: the second VEHICLE line's Map.set would
 * silently overwrite the first, and the OPERATOR line would pair with
 * whichever one survived. assignmentBlockId is null for pre-shift-support
 * data, so legacy lines (never more than one per vehicle+date anyway) key
 * exactly as before.
 */
function vehiclePairingKey(dateStr, line) {
    return `${dateStr}-${line.vehicleId}-${line.assignmentBlockId ?? ""}`;
}

export function buildDetailedRows(lines) {
    const detailedMap = new Map();
    const remainingLines = [];

    for (const line of lines) {
        const dVal = new Date(line.date);
        const dateStr = !isNaN(dVal.getTime())
            ? `${dVal.getFullYear()}-${String(dVal.getMonth() + 1).padStart(2, '0')}-${String(dVal.getDate()).padStart(2, '0')}`
            : "";
        const bt = line.blockType || "VEHICLE";

        if (bt === "VEHICLE") {
            const key = vehiclePairingKey(dateStr, line);
            detailedMap.set(key, { ...line, _dateLabel: formatPDFDate(dVal, "dd MMM"), _shiftLabel: extractShiftLabel(line.resourceNameSnapshot) });
        } else {
            remainingLines.push(line);
        }
    }

    for (const [index, line] of remainingLines.entries()) {
        const dVal = new Date(line.date);
        const dateStr = !isNaN(dVal.getTime())
            ? `${dVal.getFullYear()}-${String(dVal.getMonth() + 1).padStart(2, '0')}-${String(dVal.getDate()).padStart(2, '0')}`
            : "";
        const bt = line.blockType || "VEHICLE";

        if (bt === "OPERATOR" && line.vehicleId) {
            const key = vehiclePairingKey(dateStr, line);
            if (detailedMap.has(key)) {
                const vehicleEntry = detailedMap.get(key);
                vehicleEntry.operator = line.operator || { name: line.resourceNameSnapshot, id: line.operatorId };
                vehicleEntry.operatorName = line.operatorName || line.resourceNameSnapshot;
                // Show the operator's regular/OT/holiday split, not the vehicle's —
                // the VEHICLE line always reports flat regular hours (dry rent bills
                // the same regardless of weekend), while the OPERATOR line carries
                // the true worked-hours breakdown for this deployment-day.
                vehicleEntry.regularHours = line.regularHours;
                vehicleEntry.overtimeHours = line.overtimeHours;
                vehicleEntry.holidayHours = line.holidayHours;
                continue;
            }
        }
        const uniqueKey = `OTHER-${line.id ?? index}`;
        detailedMap.set(uniqueKey, { ...line, _dateLabel: formatPDFDate(dVal, "dd MMM"), _shiftLabel: extractShiftLabel(line.resourceNameSnapshot) });
    }

    return Array.from(detailedMap.values());
}

function applyViewMode(lines, mode) {
    if (mode !== "GROUP_BY_RESOURCE" && mode !== "GROUP_BY_DETOUR" && mode !== "DETAILED") {
        mode = "DETAILED";
    }
    if (mode === "DETAILED") {
        return buildDetailedRows(lines).sort((a, b) => new Date(a.date) - new Date(b.date));
    }

    if (mode === "GROUP_BY_DETOUR") {
        // Only lines that actually belong to a detour get grouped into one row per
        // detour. Everything else (a plain vehicle-with-operator, standalone
        // material, etc.) has nothing to do with detours and stays exactly as it
        // would look in Detailed — it must not collapse into one blob.
        const detourLines = lines.filter((l) => l.detourBlockId);
        const nonDetourLines = lines.filter((l) => !l.detourBlockId);

        // A VEHICLE line and its paired OPERATOR line (same date + vehicleId) represent
        // the same physical hours worked that day — sum only the OPERATOR line's hours
        // (it carries the true regular/OT/holiday split) and skip the paired VEHICLE
        // line's hours, so a detour with a vehicle+operator pair isn't double counted.
        const pairedVehicleDaysInDetours = new Set(
            detourLines
                .filter((l) => l.blockType === "OPERATOR" && l.vehicleId)
                .map((l) => `${new Date(l.date).getTime()}-${l.vehicleId}`)
        );
        const detourGroups = new Map();
        for (const line of detourLines) {
            const key = `DET-${line.detourBlockId}`;
            if (!detourGroups.has(key)) {
                detourGroups.set(key, { ...line, _dates: [], regularHours: 0, overtimeHours: 0, holidayHours: 0, totalHours: 0, billedHours: 0, quantity: 0, calculatedAmount: 0, _isDetourGroup: true });
            }
            const entry = detourGroups.get(key);
            entry._dates.push(line.date);
            entry.calculatedAmount += Number(line.calculatedAmount || 0);
            // billedHours only ever lives on the VEHICLE line (every other blockType stores
            // null) — accumulate it before the duplicate-hours skip below, which exists to
            // avoid double-counting regular/OT/holiday hours between a paired VEHICLE+OPERATOR
            // combo, not to drop the VEHICLE line's own billed-hours figure. Skipping it here
            // used to zero out billedHours for every detour group, which then rendered a bogus
            // "(bill 0.0)" next to real hours whenever a detour had a divergent VEHICLE line.
            entry.billedHours += (line.billedHours != null ? Number(line.billedHours) : 0);
            const isDuplicateVehicleHours = line.blockType === "VEHICLE"
                && pairedVehicleDaysInDetours.has(`${new Date(line.date).getTime()}-${line.vehicleId}`);
            if (isDuplicateVehicleHours) continue;
            entry.regularHours += Number(line.regularHours || 0);
            entry.overtimeHours += Number(line.overtimeHours || 0);
            entry.holidayHours += Number(line.holidayHours || 0);
            entry.totalHours += Number(line.totalHours || 0);
            entry.quantity += Number(line.quantity || 0);
        }
        const detourRows = Array.from(detourGroups.values()).map((entry) => {
            const timestamps = entry._dates.map((d) => new Date(d).getTime()).filter(Boolean);
            const minDate = timestamps.length ? new Date(Math.min(...timestamps)) : null;
            const maxDate = timestamps.length ? new Date(Math.max(...timestamps)) : null;
            const _dateLabel = minDate && maxDate && minDate.getTime() !== maxDate.getTime()
                ? `${formatPDFDate(minDate, "dd MMM")} – ${formatPDFDate(maxDate, "dd MMM")}`
                : minDate ? formatPDFDate(minDate, "dd MMM") : "—";
            return { ...entry, _dateLabel, date: minDate || entry.date };
        });

        const nonDetourRows = buildDetailedRows(nonDetourLines);
        return [...nonDetourRows, ...detourRows].sort((a, b) => new Date(a.date) - new Date(b.date));
    }

    // GROUP_BY_RESOURCE
    const grouped = new Map();
    for (const line of lines) {
        const blockType = line.blockType || "VEHICLE";
        let key;
        if (blockType === "VEHICLE") key = `V-${line.vehicleId}`;
        else if (blockType === "OPERATOR") key = `O-${line.operatorId}`;
        else if (blockType === "MATERIAL") key = `M-${line.materialId}`;
        else key = `L-${line.labourTypeId}`;

        if (!grouped.has(key)) {
            grouped.set(key, { ...line, _dates: [], regularHours: 0, overtimeHours: 0, holidayHours: 0, totalHours: 0, billedHours: 0, quantity: 0, calculatedAmount: 0 });
        }
        const entry = grouped.get(key);
        entry._dates.push(line.date);
        entry.regularHours += Number(line.regularHours || 0);
        entry.overtimeHours += Number(line.overtimeHours || 0);
        entry.holidayHours += Number(line.holidayHours || 0);
        entry.totalHours += Number(line.totalHours || 0);
        entry.billedHours += (line.billedHours != null ? Number(line.billedHours) : 0);
        entry.quantity += Number(line.quantity || 0);
        entry.calculatedAmount += Number(line.calculatedAmount || 0);
    }

    return Array.from(grouped.values()).map(entry => {
        const timestamps = entry._dates.map(d => new Date(d).getTime()).filter(Boolean);
        const minDate = timestamps.length ? new Date(Math.min(...timestamps)) : null;
        const maxDate = timestamps.length ? new Date(Math.max(...timestamps)) : null;
        const _dateLabel = minDate && maxDate && minDate.getTime() !== maxDate.getTime()
            ? `${formatPDFDate(minDate, "dd MMM")} – ${formatPDFDate(maxDate, "dd MMM")}`
            : minDate ? formatPDFDate(minDate, "dd MMM") : "—";
        return { ...entry, _dateLabel };
    });
}

function formatPDFRow(line, activeViewMode, includeVehicleDetails, includeShiftTime = true, showBilledHours = false) {
    const bt = line.blockType || "VEHICLE";
    const baseDateLabel = line._dateLabel || formatPDFDate(line.date, "dd/MM/yyyy");
    const dateLabel = (includeShiftTime && line._shiftLabel) ? `${baseDateLabel}\n${line._shiftLabel}` : baseDateLabel;

    if (line._isDetourGroup) {
        return [
            dateLabel,
            [line.detourTemplateName || "Detour Service", bundlePackageLabel(line)].filter(Boolean).join("\n"),
            "DETOUR",
            "-", "-", "-",
            (new Set(line._dates).size || 1).toString()
        ];
    }

    if (activeViewMode === "BUNDLE_SUMMARY") {
        return [
            dateLabel,
            line.detourTemplateName || line.resourceNameSnapshot || bt,
            bt,
            "-", "-", "-",
            (new Set(line._dates).size || line.quantity || 1).toString()
        ];
    }

    if (activeViewMode === "GROUP_BY_VEHICLE_TYPE") {
        return [
            dateLabel,
            line.vehicleTypeName || "Other Vehicles",
            "VEHICLE TYPE",
            line.regularHours?.toFixed(1) ?? "0.0",
            line.overtimeHours?.toFixed(1) ?? "0.0",
            line.holidayHours?.toFixed(1) ?? "0.0",
            line.totalHours?.toFixed(1) ?? "0.0"
        ];
    }

    if (activeViewMode === "GROUP_BY_OPERATOR") {
        const opName = line.operator?.name || line.operatorName || line.resourceNameSnapshot || "No Operator";
        return [
            dateLabel,
            opName,
            "OPERATOR",
            line.regularHours?.toFixed(1) ?? "0.0",
            line.overtimeHours?.toFixed(1) ?? "0.0",
            line.holidayHours?.toFixed(1) ?? "0.0",
            line.totalHours?.toFixed(1) ?? "0.0"
        ];
    }

    // Default detailed / group by resource
    // Person-mode labour is hours-based (like an operator), decided by the line's own snapshot.
    if (bt === "LABOUR" && line.labourMode === "PERSON") {
        return [
            dateLabel,
            line.labour?.labourType || line.labourTypeName || line.resourceNameSnapshot || "-",
            "LABOUR",
            Number(line.regularHours || 0).toFixed(1),
            Number(line.overtimeHours || 0).toFixed(1),
            Number(line.holidayHours || 0).toFixed(1),
            Number(line.totalHours || 0).toFixed(1)
        ];
    }
    if (bt === "MATERIAL" || bt === "LABOUR") {
        const resourceName = bt === "MATERIAL"
            ? (line.material?.name || line.materialName || line.resourceNameSnapshot || "-")
            : (line.labour?.labourType || line.labourTypeName || line.resourceNameSnapshot || "-");
        return [
            dateLabel,
            resourceName,
            bt,
            "-", "-", "-",
            line.quantity?.toString() ?? "0"
        ];
    }

    const vehicleId = line.vehicle ? (line.vehicle.vehicleCode || `VEH-${line.vehicle.id}`) : (line.resourceNameSnapshot || "-");
    const vehicleSubtext = line.vehicle
        ? `${line.vehicle.brand?.name || "No Brand"}${line.vehicle.model?.name ? " " + line.vehicle.model.name : ""} • ${line.vehicle.regNo || "No Reg"}`
        : null;
    const vehicleLabel = line.vehicle && includeVehicleDetails
        ? `${vehicleId}\n${vehicleSubtext}`
        : vehicleId;
    const opLabel = line.operator?.name || line.operatorName || "-";

    const totalStr = line.totalHours?.toFixed(1) ?? "0.0";
    // A short day under Daily billing still bills a full day's rent — when this timesheet's
    // "Include Billed Hours in PDF" checkbox is on, surface that alongside the real Total.
    // Kept as an in-cell suffix (not a new column) since buildTotalsFooterRow's parseFloat()
    // stops at the first non-numeric character, so the footer/summary totals stay unaffected.
    const billedSuffix = (showBilledHours && bt === "VEHICLE" && line.billedHours != null
        && Math.abs(Number(line.billedHours) - Number(line.totalHours || 0)) > 0.001)
        ? ` (bill ${Number(line.billedHours).toFixed(1)})` : "";

    return [
        dateLabel,
        vehicleLabel,
        opLabel,
        line.regularHours?.toFixed(1) ?? "0.0",
        line.overtimeHours?.toFixed(1) ?? "0.0",
        line.holidayHours?.toFixed(1) ?? "0.0",
        `${totalStr}${billedSuffix}`
    ];
}

function buildTotalsFooterRow(tableRows, tableHeaders) {
    const headers = tableHeaders[0];
    const sumCol = (idx) => tableRows.reduce((acc, row) => {
        const v = parseFloat(row[idx]);
        return acc + (isNaN(v) ? 0 : v);
    }, 0);
    const lastIdx = headers.length - 1;
    const normalIdx = headers.indexOf("Normal");
    const labelIdx = normalIdx > 0 ? normalIdx - 1 : 0;
    return headers.map((h, i) => {
        if (i === labelIdx) return "Total";
        if (h === "Normal" || h === "OT" || h === "Hol") return sumCol(i).toFixed(1);
        if (i === lastIdx) return sumCol(i).toFixed(1);
        return "";
    });
}

const VIEW_MODE_LABELS = {
    DETAILED: "Detailed Logs",
    GROUP_BY_RESOURCE: "Resource Summary",
    GROUP_BY_DETOUR: "Detour Service Summary",
};

export async function generateTimesheetPDF(timesheet, viewModeOverride = null, includeVehicleDetails = false, includeOperator = false, includeShiftTime = true, includeBilledHours = false) {
    const doc = new jsPDF();
    const activeViewMode = viewModeOverride || timesheet.viewMode || "DETAILED";
    const rawLines = Array.isArray(timesheet.lines) ? timesheet.lines : [];
    const lines = applyViewMode(rawLines, activeViewMode);

    const totalVehicles = timesheet.totalVehicles ?? new Set(rawLines.map((l) => l.vehicleId).filter(Boolean)).size;
    const totalOperators = timesheet.totalOperators ?? new Set(rawLines.map((l) => l.operatorId).filter(Boolean)).size;
    const totalDays = new Set(rawLines.map((l) => l.date)).size;
    const company = timesheet.companySettings || {};
    const branding = timesheet.branding
        || await fetch("/api/settings/branding").then((r) => r.ok ? r.json() : null).catch(() => null)
        || {};
    const pdfLogoUrl = company.pdfLogoUrl || branding.logoUrl;
    const pdfThemeColor = hexToRgbArray(company.pdfThemeColor || branding.primaryColor);
    const logoDataUrl = await loadImageData(pdfLogoUrl);
    // HEADER
    const headerTop = 15;
    const LOGO_MAX_W = 55;
    const LOGO_MAX_H = 25;
    let logoRenderedH = 0;
    if (logoDataUrl) {
        const { w: lw, h: lh } = getLogoDimensions(logoDataUrl, LOGO_MAX_W, LOGO_MAX_H);
        doc.addImage(logoDataUrl, "PNG", 14, headerTop - 2, lw, lh);
        logoRenderedH = lh;
    }
    // Large "TIMESHEET" title — always black, same font as TAX INVOICE in pdfGenerator
    doc.setFontSize(22);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(0, 0, 0);
    doc.text("TIMESHEET", 196, 20, { align: "right" });
    doc.setFont("helvetica", "normal");
    // Sub-details right-aligned below the title
    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    const headerRightX = 196;
    doc.text(`Timesheet #:  ${timesheet.timesheetCode}`, headerRightX, 30, { align: "right" });
    doc.text(`Period:  ${formatPDFDate(timesheet.periodStart, "dd MMM yyyy")} – ${formatPDFDate(timesheet.periodEnd, "dd MMM yyyy")}`, headerRightX, 35, { align: "right" });
    doc.text(`Generated:  ${format(new Date(), "dd MMM yyyy")}`, headerRightX, 40, { align: "right" });
    if (timesheet.assignments?.length > 0) {
        doc.text(`Assignment:  ${timesheet.assignments.map((a) => a.assignmentCode).join(", ")}`, headerRightX, 45, { align: "right" });
    }
    // Company block starts after logo bottom (+8pt gap) or headerTop+10 if no logo
    let companyY = logoDataUrl ? (headerTop - 2 + logoRenderedH + 8) : (headerTop + 10);
    companyY = Math.max(companyY, headerTop + 10);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    const compNameW = doc.splitTextToSize(company.companyName || branding.appName || "Company", 100);
    doc.text(compNameW, 14, companyY);
    companyY += compNameW.length * 5;
    doc.setFont("helvetica", "normal");
    if (company.address) {
        const addrW = doc.splitTextToSize(company.address, 100);
        doc.text(addrW, 14, companyY);
        companyY += addrW.length * 5;
    }
    const cityLine = [company.city, company.state, company.country].filter(Boolean).join(", ");
    if (cityLine) {
        doc.text(cityLine, 14, companyY);
        companyY += 5;
    }
    if (company.email) {
        doc.text(`Email: ${company.email}`, 14, companyY);
        companyY += 5;
    }
    if (company.phone) {
        doc.text(`Contact: ${company.phone}`, 14, companyY);
        companyY += 5;
    }
    if (company.taxNumber) {
        doc.text(`TRN: ${company.taxNumber}`, 14, companyY);
        companyY += 5;
    }
    const headerBottom = companyY + 2;
    doc.setLineWidth(0.6);
    doc.line(14, headerBottom, 196, headerBottom);
    // PARTY BLOCKS
    const partiesStartY = headerBottom + 8;
    const colLeft = 14;
    const colRight = 110;
    const colLeftMaxW = 88;   // max width before right column
    const colRightMaxW = 86;  // from col 110 to page edge 196

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("Customer", colLeft, partiesStartY);
    doc.text("Project", colRight, partiesStartY);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);

    // Customer name (wrapped) — supports both nested {customer: {companyName}} and flat {companyName}
    let custY = partiesStartY + 6;
    const resolvedCustomerName = timesheet.customer?.companyName || timesheet.companyName || "-";
    const resolvedCustomerAddress = timesheet.customer?.address || timesheet.customerAddress || null;
    const resolvedCustomerEmail = timesheet.customer?.email || timesheet.customerEmail || null;
    const resolvedCustomerPhone = timesheet.customer?.phone || timesheet.customerPhone || null;
    const resolvedProjectName = timesheet.project?.name || timesheet.projectName || "-";

    const custNameLines = doc.splitTextToSize(resolvedCustomerName, colLeftMaxW);
    doc.text(custNameLines, colLeft, custY);
    custY += custNameLines.length * 5;

    const customerInfoLines = [
        resolvedCustomerAddress,
        resolvedCustomerEmail ? `Email: ${resolvedCustomerEmail}` : null,
        resolvedCustomerPhone ? `Phone: ${resolvedCustomerPhone}` : null,
    ].filter(Boolean);
    customerInfoLines.forEach((ln) => {
        const wrapped = doc.splitTextToSize(ln, colLeftMaxW);
        doc.text(wrapped, colLeft, custY);
        custY += wrapped.length * 5;
    });

    // Project name (wrapped)
    let projY = partiesStartY + 6;
    const projNameLines = doc.splitTextToSize(resolvedProjectName, colRightMaxW);
    doc.text(projNameLines, colRight, projY);
    projY += projNameLines.length * 5;

    const projectInfoLines = [
        timesheet.lpoNumber ? `LPO Ref: ${timesheet.lpoNumber}` : null
    ].filter(Boolean);
    projectInfoLines.forEach((ln) => {
        const wrapped = doc.splitTextToSize(ln, colRightMaxW);
        doc.text(wrapped, colRight, projY);
        projY += wrapped.length * 5;
    });

    const summaryStartY = Math.max(custY, projY) + 10;
    // SUMMARY
    doc.setFont("helvetica", "bold");
    doc.text("Summary", 14, summaryStartY);
    doc.setLineWidth(0.5);
    doc.line(14, summaryStartY + 2, 196, summaryStartY + 2);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    const summaryData = [
        activeViewMode === "GROUP_BY_DETOUR"
            ? ["Total Days", totalDays.toString()]
            // Sum from the rows actually rendered in this view (not the globally-deduplicated
            // timesheet.totalHours) so the Summary metric always agrees with the table's own
            // Total footer row below — GROUP_BY_RESOURCE intentionally shows VEHICLE and
            // OPERATOR as separate resource rows, so their footer sum legitimately differs
            // from the global total; the two numbers must not contradict each other on the page.
            : ["Total Hours", lines.reduce((s, l) => s + Number(l.totalHours || 0), 0).toFixed(1)],
        ["Total Vehicles", totalVehicles.toString()],
        ["Total Operators", totalOperators.toString()],
    ];
    autoTable(doc, {
        startY: summaryStartY + 5,
        head: [['Metric', 'Value']],
        body: summaryData,
        theme: 'plain',
        tableWidth: 90,
        styles: { fontSize: 10, cellPadding: 2 },
    });
    // DETAILED LINES
    const linesStartY = doc.lastAutoTable.finalY + 14;
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    const headingText = VIEW_MODE_LABELS[activeViewMode] || "Detailed Logs";
    doc.text(headingText, 14, linesStartY - 4);
    
    const hideOperatorColumn = ["DETAILED", "GROUP_BY_RESOURCE", "GROUP_BY_DETOUR"].includes(activeViewMode) && !includeOperator;
    const tableRows = lines.map((line) => {
        const row = formatPDFRow(line, activeViewMode, includeVehicleDetails, includeShiftTime, includeBilledHours);
        return hideOperatorColumn ? row.filter((_, i) => i !== 2) : row;
    });

    const tableHeaders = activeViewMode === "BUNDLE_SUMMARY"
        ? [['Date', 'Description', 'Type', 'Normal', 'OT', 'Hol', 'Days']]
        : [['Date', 'Vehicle/Resource', 'Operator/Type', 'Normal', 'OT', 'Hol', 'Total/Qty']];
    if (hideOperatorColumn) {
        tableHeaders[0] = tableHeaders[0].filter((_, i) => i !== 2);
    }

    autoTable(doc, {
        startY: linesStartY,
        head: tableHeaders,
        body: tableRows,
        foot: [buildTotalsFooterRow(tableRows, tableHeaders)],
        showFoot: 'lastPage',
        theme: 'striped',
        headStyles: { fillColor: [55, 65, 81], textColor: [255, 255, 255] },
        footStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: 'bold' },
        didParseCell: (data) => {
            if (data.section === 'foot' && data.cell.raw !== '') {
                data.cell.styles.fillColor = [230, 230, 230];
            }
        },
        styles: { fontSize: 9 },
        columnStyles: { 0: { cellWidth: 28 } }
    });
    // FOOTER SIGNATURES
    let finalY = doc.lastAutoTable.finalY + 24;
    if (finalY > 270) { doc.addPage(); finalY = 30; }
    doc.setFontSize(10);
    doc.text("Authorized Signature:", 14, finalY);
    doc.line(60, finalY, 110, finalY);
    doc.text("Customer Signature:", 120, finalY);
    doc.line(170, finalY, 200, finalY);
    doc.save(`${timesheet.timesheetCode}.pdf`);
}

export async function generateTimesheetPDFBuffer(timesheet, includeVehicleDetails = false, includeOperator = false, includeShiftTime = true, includeBilledHours = false) {
    const doc = new jsPDF();
    const activeViewMode = timesheet.viewMode || "DETAILED";
    const rawLines = Array.isArray(timesheet.lines) ? timesheet.lines : [];
    const lines = applyViewMode(rawLines, activeViewMode);

    const totalVehicles = timesheet.totalVehicles ?? new Set(rawLines.map((l) => l.vehicleId).filter(Boolean)).size;
    const totalOperators = timesheet.totalOperators ?? new Set(rawLines.map((l) => l.operatorId).filter(Boolean)).size;
    const totalDays = new Set(rawLines.map((l) => l.date)).size;
    const company = timesheet.companySettings || {};
    const branding = timesheet.branding || {};
    const pdfLogoUrl = company.pdfLogoUrl || branding.logoUrl;
    const pdfThemeColor = hexToRgbArray(company.pdfThemeColor || branding.primaryColor);
    const logoDataUrl = await loadImageData(pdfLogoUrl);
    // HEADER
    const headerTop = 15;
    const LOGO_MAX_W = 55;
    const LOGO_MAX_H = 25;
    let logoRenderedH = 0;
    if (logoDataUrl) {
        const { w: lw, h: lh } = getLogoDimensions(logoDataUrl, LOGO_MAX_W, LOGO_MAX_H);
        doc.addImage(logoDataUrl, "PNG", 14, headerTop - 2, lw, lh);
        logoRenderedH = lh;
    }
    // Large "TIMESHEET" title — always black, same font as TAX INVOICE in pdfGenerator
    doc.setFontSize(22);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(0, 0, 0);
    doc.text("TIMESHEET", 196, 20, { align: "right" });
    doc.setFont("helvetica", "normal");
    // Sub-details right-aligned below the title
    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    const headerRightX = 196;
    doc.text(`Timesheet #:  ${timesheet.timesheetCode}`, headerRightX, 30, { align: "right" });
    doc.text(`Period:  ${formatPDFDate(timesheet.periodStart, "dd MMM yyyy")} – ${formatPDFDate(timesheet.periodEnd, "dd MMM yyyy")}`, headerRightX, 35, { align: "right" });
    doc.text(`Generated:  ${format(new Date(), "dd MMM yyyy")}`, headerRightX, 40, { align: "right" });
    if (timesheet.assignments?.length > 0) {
        doc.text(`Assignment:  ${timesheet.assignments.map((a) => a.assignmentCode).join(", ")}`, headerRightX, 45, { align: "right" });
    }
    // Company block starts after logo bottom (+8pt gap) or headerTop+10 if no logo
    let companyY = logoDataUrl ? (headerTop - 2 + logoRenderedH + 8) : (headerTop + 10);
    companyY = Math.max(companyY, headerTop + 10);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    const compNameW2 = doc.splitTextToSize(company.companyName || branding.appName || "Company", 100);
    doc.text(compNameW2, 14, companyY);
    companyY += compNameW2.length * 5;
    doc.setFont("helvetica", "normal");
    if (company.address) {
        const addrW2 = doc.splitTextToSize(company.address, 100);
        doc.text(addrW2, 14, companyY);
        companyY += addrW2.length * 5;
    }
    const cityLine = [company.city, company.state, company.country].filter(Boolean).join(", ");
    if (cityLine) {
        doc.text(cityLine, 14, companyY);
        companyY += 5;
    }
    if (company.email) {
        doc.text(`Email: ${company.email}`, 14, companyY);
        companyY += 5;
    }
    if (company.phone) {
        doc.text(`Contact: ${company.phone}`, 14, companyY);
        companyY += 5;
    }
    if (company.taxNumber) {
        doc.text(`TRN: ${company.taxNumber}`, 14, companyY);
        companyY += 5;
    }
    const headerBottom = companyY + 2;
    doc.setLineWidth(0.6);
    doc.line(14, headerBottom, 196, headerBottom);
    // PARTY BLOCKS
    const partiesStartY = headerBottom + 8;
    const colLeft = 14;
    const colRight = 110;
    const colLeftMaxW = 88;
    const colRightMaxW = 86;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("Customer", colLeft, partiesStartY);
    doc.text("Project", colRight, partiesStartY);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);

    // Customer name (wrapped) — supports both nested {customer: {companyName}} and flat {companyName}
    let custY = partiesStartY + 6;
    const resolvedCustomerName2 = timesheet.customer?.companyName || timesheet.companyName || "-";
    const resolvedCustomerAddress2 = timesheet.customer?.address || timesheet.customerAddress || null;
    const resolvedCustomerEmail2 = timesheet.customer?.email || timesheet.customerEmail || null;
    const resolvedCustomerPhone2 = timesheet.customer?.phone || timesheet.customerPhone || null;
    const resolvedProjectName2 = timesheet.project?.name || timesheet.projectName || "-";

    const custNameLines2 = doc.splitTextToSize(resolvedCustomerName2, colLeftMaxW);
    doc.text(custNameLines2, colLeft, custY);
    custY += custNameLines2.length * 5;

    const customerInfoLines2 = [
        resolvedCustomerAddress2,
        resolvedCustomerEmail2 ? `Email: ${resolvedCustomerEmail2}` : null,
        resolvedCustomerPhone2 ? `Phone: ${resolvedCustomerPhone2}` : null,
    ].filter(Boolean);
    customerInfoLines2.forEach((ln) => {
        const wrapped = doc.splitTextToSize(ln, colLeftMaxW);
        doc.text(wrapped, colLeft, custY);
        custY += wrapped.length * 5;
    });

    // Project name (wrapped)
    let projY = partiesStartY + 6;
    const projNameLines2 = doc.splitTextToSize(resolvedProjectName2, colRightMaxW);
    doc.text(projNameLines2, colRight, projY);
    projY += projNameLines2.length * 5;

    const projectInfoLines2 = [
        timesheet.lpoNumber ? `LPO Ref: ${timesheet.lpoNumber}` : null
    ].filter(Boolean);
    projectInfoLines2.forEach((ln) => {
        const wrapped = doc.splitTextToSize(ln, colRightMaxW);
        doc.text(wrapped, colRight, projY);
        projY += wrapped.length * 5;
    });

    const summaryStartY = Math.max(custY, projY) + 10;
    doc.setFont("helvetica", "bold");
    doc.text("Summary", 14, summaryStartY);
    doc.setLineWidth(0.5);
    doc.line(14, summaryStartY + 2, 196, summaryStartY + 2);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    const summaryData = [
        activeViewMode === "GROUP_BY_DETOUR"
            ? ["Total Days", String(totalDays)]
            // Sum from the rows actually rendered in this view (not the globally-deduplicated
            // timesheet.totalHours) so the Summary metric always agrees with the table's own
            // Total footer row below — GROUP_BY_RESOURCE intentionally shows VEHICLE and
            // OPERATOR as separate resource rows, so their footer sum legitimately differs
            // from the global total; the two numbers must not contradict each other on the page.
            : ["Total Hours", lines.reduce((s, l) => s + Number(l.totalHours || 0), 0).toFixed(1)],
        ["Total Vehicles", String(totalVehicles)],
        ["Total Operators", String(totalOperators)],
    ];
    autoTable(doc, {
        startY: summaryStartY + 5,
        head: [['Metric', 'Value']],
        body: summaryData,
        theme: 'plain',
        tableWidth: 90,
        styles: { fontSize: 10, cellPadding: 2 },
    });
    const linesStartY = doc.lastAutoTable.finalY + 15;
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    const headingText = VIEW_MODE_LABELS[activeViewMode] || "Detailed Logs";
    doc.text(headingText, 14, linesStartY - 5);
    
    const hideOperatorColumn = ["DETAILED", "GROUP_BY_RESOURCE", "GROUP_BY_DETOUR"].includes(activeViewMode) && !includeOperator;
    const tableRows = lines.map((line) => {
        const row = formatPDFRow(line, activeViewMode, includeVehicleDetails, includeShiftTime, includeBilledHours);
        return hideOperatorColumn ? row.filter((_, i) => i !== 2) : row;
    });

    const tableHeaders = activeViewMode === "BUNDLE_SUMMARY"
        ? [['Date', 'Description', 'Type', 'Normal', 'OT', 'Hol', 'Days']]
        : [['Date', 'Vehicle/Resource', 'Operator/Type', 'Normal', 'OT', 'Hol', 'Total/Qty']];
    if (hideOperatorColumn) {
        tableHeaders[0] = tableHeaders[0].filter((_, i) => i !== 2);
    }

    autoTable(doc, {
        startY: linesStartY,
        head: tableHeaders,
        body: tableRows,
        foot: [buildTotalsFooterRow(tableRows, tableHeaders)],
        showFoot: 'lastPage',
        theme: 'striped',
        headStyles: { fillColor: [55, 65, 81], textColor: [255, 255, 255] },
        footStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: 'bold' },
        didParseCell: (data) => {
            if (data.section === 'foot' && data.cell.raw !== '') {
                data.cell.styles.fillColor = [230, 230, 230];
            }
        },
        styles: { fontSize: 9 },
        columnStyles: { 0: { cellWidth: 28 } }
    });
    let finalY = doc.lastAutoTable.finalY + 24;
    if (finalY > 270) { doc.addPage(); finalY = 30; }
    doc.setFontSize(10);
    doc.text("Authorized Signature:", 14, finalY);
    doc.line(60, finalY, 110, finalY);
    doc.text("Customer Signature:", 120, finalY);
    doc.line(170, finalY, 200, finalY);
    const buffer = Buffer.from(doc.output("arraybuffer"));
    return buffer;
}
