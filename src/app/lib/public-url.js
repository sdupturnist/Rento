/**
 * Public base URL for links/images inside outgoing e-mails.
 *
 * Behind the IIS reverse proxy the Node server only sees http://localhost:3011, so request.nextUrl.origin is
 * useless there. Resolution order: APP_BASE_URL, NEXT_PUBLIC_APP_URL, x-forwarded-host (+ x-forwarded-proto),
 * the Host header, request.nextUrl.origin. A loopback / unspecified host is never returned.
 * Set APP_BASE_URL in production: forwarded headers are only as trustworthy as the proxy in front of the app.
 */

const LOCAL_HOST_RE = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1?\]?)$/i;
const HOST_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:\d{1,5})?$/;

const first = (v) => String(v || "").split(",")[0].trim();

function hostnameOf(host) {
    return host.replace(/:\d+$/, "");
}

function cleanBase(raw) {
    const v = String(raw || "").trim().replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(v)) return null;
    try {
        const u = new URL(v);
        if (LOCAL_HOST_RE.test(u.hostname)) return null;
        return `${u.protocol}//${u.host}${u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "")}`;
    } catch {
        return null;
    }
}

/** @param request NextRequest (or anything with `headers.get` and optionally `nextUrl.origin`). Returns a base URL without trailing slash, or null. */
export function getPublicBaseUrl(request, env = process.env) {
    const fromEnv = cleanBase(env.APP_BASE_URL) || cleanBase(env.NEXT_PUBLIC_APP_URL);
    if (fromEnv) return fromEnv;

    const get = (n) => request?.headers?.get?.(n) || "";
    const fwdHost = first(get("x-forwarded-host"));
    if (fwdHost && HOST_RE.test(fwdHost) && !LOCAL_HOST_RE.test(hostnameOf(fwdHost))) {
        const proto = first(get("x-forwarded-proto")).toLowerCase();
        return `${proto === "http" ? "http" : "https"}://${fwdHost}`;
    }
    const host = first(get("host"));
    if (host && HOST_RE.test(host) && !LOCAL_HOST_RE.test(hostnameOf(host))) {
        const proto = first(get("x-forwarded-proto")).toLowerCase();
        return `${proto === "http" ? "http" : "https"}://${host}`;
    }
    return cleanBase(request?.nextUrl?.origin);
}

/** Absolute URL for a stored relative asset path ("/uploads/..."); absolute URLs pass through; null when no public base is known. */
export function toAbsoluteEmailAssetUrl(url, request, env = process.env) {
    if (!url) return null;
    if (/^https?:\/\//i.test(url)) return url;
    const base = getPublicBaseUrl(request, env);
    if (!base) return null;
    return `${base}${url.startsWith("/") ? "" : "/"}${url}`;
}
