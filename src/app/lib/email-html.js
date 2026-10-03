// HTML-escaping for the HTML email templates (src/templates/emails/*.html). Customer names,
// sender names, the app name and branding URLs are user-controlled data; interpolating them raw
// let markup/script-looking text through into the message body. Normal text (letters, digits,
// spaces, punctuation other than & < > " ') is unchanged by escaping.
export function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

// Template variables that already contain trusted, pre-built markup (built with
// buildEmailLogoHtml below, which escapes its own inputs).
export const RAW_HTML_TEMPLATE_KEYS = new Set(["LOGO_HTML"]);

export function renderEmailTemplate(raw, variables = {}, rawKeys = RAW_HTML_TEMPLATE_KEYS) {
    return String(raw).replace(/{{(.*?)}}/g, (_, key) => {
        const name = key.trim();
        const value = variables[name] ?? "";
        return rawKeys.has(name) ? String(value) : escapeHtml(value);
    });
}

export function buildEmailLogoHtml({ absoluteLogoUrl, appName, appInitials }) {
    const name = escapeHtml(appName);
    if (absoluteLogoUrl) {
        return `<img src="${escapeHtml(absoluteLogoUrl)}" alt="${name}" style="height:42px; width:auto; object-fit:contain;" />`;
    }
    return `<div style="display:flex; align-items:center; gap:10px;"><div style="width:42px; height:42px; border-radius:12px; background:#4f46e5; display:flex; align-items:center; justify-content:center; color:#fff; font-weight:700; font-size:16px;">${escapeHtml(appInitials)}</div><div style="font-size:18px; font-weight:700; color:#0f172a;">${name}</div></div>`;
}
