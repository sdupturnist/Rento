import { randomInt } from "crypto";

const WINDOW_MS = 60 * 1000; // 1 minute
const MAX_ATTEMPTS = 10; // per window
// In-memory store per Node.js instance; for distributed environments replace with Redis.
const buckets = new Map();

// Bounds the Map's growth: without this, every distinct key ever seen (e.g. one per attempted
// email) stays in memory forever, since nothing ever deletes an expired entry. Sweeping a
// fraction of the time keeps this cheap while still bounding worst-case memory.
const SWEEP_DENOMINATOR = 50; // ~2% of calls trigger a sweep
function sweepExpired() {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
        if (bucket.expires <= now) buckets.delete(key);
    }
}

function getBucket(key, windowMs = WINDOW_MS) {
    const now = Date.now();
    const bucket = buckets.get(key);
    if (bucket && bucket.expires > now) {
        return bucket;
    }
    const fresh = { count: 0, expires: now + windowMs };
    buckets.set(key, fresh);
    return fresh;
}
// `options.max` / `options.windowMs` let a caller use a different budget for a different key
// space (e.g. a looser per-IP limit); defaults are unchanged for existing callers.
export async function checkRateLimit(key, options = {}) {
    const max = options.max ?? MAX_ATTEMPTS;
    if (randomInt(0, SWEEP_DENOMINATOR) === 0) sweepExpired();
    const bucket = getBucket(key, options.windowMs ?? WINDOW_MS);
    bucket.count += 1;
    const remaining = max - bucket.count;
    const resetMs = bucket.expires - Date.now();
    const limited = bucket.count > max;
    return { limited, remaining: Math.max(0, remaining), resetMs: Math.max(0, resetMs) };
}
