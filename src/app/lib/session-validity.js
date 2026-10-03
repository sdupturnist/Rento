// Server-side revocation for JWT sessions (24h tokens are otherwise valid until they expire,
// even after the user is deactivated/deleted or moved to a different role).
//
// getSession() calls resolveSessionUser() once per request; the answer is cached per user for a
// short TTL so this costs at most one tiny indexed query per user per TTL window, not one per
// call. Failure policy is deliberately FAIL-OPEN: if the lookup itself errors (DB hiccup, pool
// exhausted, table missing during a migration) the token is trusted exactly as before, so a
// database blip can never log everybody out.
const TTL_MS = 30 * 1000;
const ERROR_TTL_MS = 5 * 1000;
const MAX_ENTRIES = 2000;
const cache = new Map();

export function invalidateSessionCache(userId) {
    if (userId === undefined || userId === null) cache.clear();
    else cache.delete(Number(userId));
}

async function defaultLookup(userId) {
    const { dbTenant } = await import("@/app/lib/db");
    const [rows] = await dbTenant("SELECT status, roleId FROM `users` WHERE id = ? LIMIT 1", [userId]);
    return rows?.[0] || null;
}

/**
 * @returns {Promise<null | { revoked: true } | { revoked: false, roleId: number|null }>}
 * null means "no information" (fail-open): keep the token as issued.
 */
export async function resolveSessionUser(userId, lookup = defaultLookup, now = Date.now()) {
    const id = Number(userId);
    if (!Number.isInteger(id) || id <= 0) return null;

    const hit = cache.get(id);
    if (hit && hit.expires > now) return hit.value;

    let value;
    let ttl = TTL_MS;
    try {
        const row = await lookup(id);
        if (!row) value = { revoked: true }; // user deleted
        else if (row.status && row.status !== "ACTIVE") value = { revoked: true };
        else value = { revoked: false, roleId: row.roleId === undefined ? undefined : row.roleId };
    } catch (error) {
        console.error("Session validity lookup failed (failing open):", error?.message || error);
        value = null;
        ttl = ERROR_TTL_MS;
    }
    if (cache.size >= MAX_ENTRIES) {
        for (const [k, v] of cache) if (v.expires <= now) cache.delete(k);
        if (cache.size >= MAX_ENTRIES) cache.clear();
    }
    cache.set(id, { value, expires: now + ttl });
    return value;
}
