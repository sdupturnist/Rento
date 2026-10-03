// Helpers for hardening /api/auth/login: a trustworthy client IP (only when a proxy chain is
// explicitly configured) and "phantom" lockouts for emails that do not exist, so an attacker
// cannot tell registered from unregistered addresses by who eventually gets the lockout reply.

// X-Forwarded-For is client-controlled except for the hops our own proxies appended. With
// TRUSTED_PROXY_HOPS=N (number of reverse proxies in front of Node, e.g. 1 for IIS) the entry N
// from the RIGHT is the address the outermost trusted proxy saw. With the default (0) NO header
// is trusted and null is returned - callers must then skip any per-IP limit (using a shared
// "unknown" key would turn a per-IP limit into a global one and lock everyone out).
export function getTrustedClientIp(headers, hops = Number(process.env.TRUSTED_PROXY_HOPS || 0)) {
    const n = Math.floor(Number(hops));
    if (!Number.isFinite(n) || n <= 0) return null;
    const raw = typeof headers?.get === "function" ? headers.get("x-forwarded-for") : null;
    if (!raw) return null;
    const parts = String(raw).split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length < n) return null;
    const ip = parts[parts.length - n];
    return ip && ip.length <= 64 ? ip : null;
}

export function normalizeLoginEmail(email) {
    return String(email || "").trim().toLowerCase();
}

const phantom = new Map(); // email -> { count, lockedAt }
const MAX_PHANTOM = 5000;
const PERMANENT_PHANTOM_MS = 24 * 60 * 60 * 1000;

function phantomLockMs(lockoutDurationMinutes) {
    const m = Number(lockoutDurationMinutes || 0);
    return m > 0 ? m * 60 * 1000 : PERMANENT_PHANTOM_MS;
}

// Mirrors what the real users-table lock does (count -> lock at maxAttempts -> expiry), for
// addresses that have no row. Returns { locked, justLocked, until }.
export function phantomLoginState(email, { maxAttempts = 5, lockoutDurationMinutes = 0 } = {}, now = Date.now()) {
    const entry = phantom.get(email);
    if (entry?.lockedAt) {
        const until = entry.lockedAt + phantomLockMs(lockoutDurationMinutes);
        if (until > now) {
            return { locked: true, justLocked: false, until: Number(lockoutDurationMinutes) > 0 ? new Date(until) : null };
        }
        phantom.delete(email);
    }
    return { locked: false, justLocked: false, until: null };
}

export function recordPhantomFailure(email, { maxAttempts = 5, lockoutDurationMinutes = 0 } = {}, now = Date.now()) {
    if (phantom.size >= MAX_PHANTOM) phantom.clear();
    const entry = phantom.get(email) || { count: 0, lockedAt: null };
    entry.count += 1;
    let justLocked = false;
    if (entry.count >= Number(maxAttempts || 5)) {
        entry.lockedAt = now;
        justLocked = true;
    }
    phantom.set(email, entry);
    return { justLocked };
}

export function __resetPhantomForTests() {
    phantom.clear();
}
