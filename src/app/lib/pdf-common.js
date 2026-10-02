/**
 * Shared pure PDF helpers, extracted out of pdfGenerator.js (the invoice PDF) so
 * quote-pdf.js doesn't become a third copy of the same four functions that
 * pdfGenerator.js and timesheet-pdf.js already each carry their own copy of.
 * pdfGenerator.js and timesheet-pdf.js are deliberately left untouched — only
 * quote-pdf.js imports from here for now; migrating the other two to this file
 * is a follow-up, not part of this change.
 *
 * formatPDFDate uses local-time accessors (getDate/getMonth/getFullYear), same as
 * timesheet-pdf.js. mysql2 returns DATE columns as local-midnight Dates, so UTC
 * accessors would print the previous day on any host east of UTC (e.g. Asia/Dubai).
 */

export function formatPDFDate(dateVal, formatType = "dd/MM/yyyy") {
    if (!dateVal) return "-";
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return "-";
    const day = d.getDate();
    const dayStr = String(day).padStart(2, "0");
    const month = d.getMonth();
    const monthStr = String(month + 1).padStart(2, "0");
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

export function ensureSpace(doc, currentY, requiredHeight) {
    const pageHeight = doc.internal.pageSize.height || 297;
    const bottomMargin = 20;
    if (currentY + requiredHeight > pageHeight - bottomMargin) {
        doc.addPage();
        return 20; // reset y to top margin of new page
    }
    return currentY;
}

export function hexToRgbArray(hex, fallback = [41, 128, 185]) {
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

/**
 * Server-side branch reads via the storage adapter directly (not
 * src/app/lib/storage's facade) — that facade imports logger.js -> auth.js ->
 * next/headers, which Next.js refuses to bundle into this file's client-side
 * callers (quote/invoice "download PDF" buttons run this in the browser too).
 */
export async function loadImageData(logoUrl) {
    if (!logoUrl) return null;
    try {
        if (typeof window === "undefined") {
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
 * scaled {w, h} that fits within maxW x maxH preserving aspect ratio.
 * Falls back to {w: maxW, h: maxH * 0.45} if dimensions can't be read.
 */
export function getLogoDimensions(dataUrl, maxW, maxH) {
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
