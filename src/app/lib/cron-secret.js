import crypto from "crypto";

/**
 * Constant-time comparison for the CRON_SECRET bearer token shared between this app and the
 * standalone RENT_CRON daemon — a plain !== short-circuits on the first mismatching character,
 * which a network-timing attacker could in principle exploit to narrow down the secret faster
 * than brute force.
 */
export function verifyCronSecret(provided) {
    const expected = process.env.CRON_SECRET;
    if (!provided || !expected) return false;
    const providedBuf = Buffer.from(provided);
    const expectedBuf = Buffer.from(expected);
    if (providedBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(providedBuf, expectedBuf);
}
