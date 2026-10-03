import { AppError } from "@/app/lib/errors";
import { toLocalDateStr } from "@/app/lib/date-utils";

/**
 * Shared duplicate / double-submit guards (v3.8.3). Pure helpers + small tx-bound queries; none of
 * them rewrite stored data.
 */

// ---------------------------------------------------------------------------------------------
// Duplicate KEYS (vehicle plate, operator licence number)
// ---------------------------------------------------------------------------------------------

const ARABIC_INDIC_ZERO = 0x0660; // ٠..٩
const EXT_ARABIC_INDIC_ZERO = 0x06f0; // ۰..۹ (Persian/Urdu)

/**
 * Comparison key for "is this the same plate / licence number": NFKC, Arabic-Indic and Persian
 * digits -> ASCII, every whitespace / zero-width / bidi-control character removed, upper-cased.
 * "K T C", "ktc" and "KTC" -> "KTC";  "DXB A 12345" and "DXB A12345" -> "DXBA12345";  "١٢٣" -> "123".
 * Punctuation is deliberately kept ("A-123" is NOT the same plate as "A123"). Returns "" for
 * null/blank (callers treat that as "no key, nothing to compare"). The STORED value is never changed.
 */
export function normalizeDupKey(value) {
    if (value === null || value === undefined) return "";
    let s = String(value).normalize("NFKC");
    s = s.replace(/[٠-٩۰-۹]/g, (ch) => {
        const cp = ch.charCodeAt(0);
        return String(cp >= EXT_ARABIC_INDIC_ZERO ? cp - EXT_ARABIC_INDIC_ZERO : cp - ARABIC_INDIC_ZERO);
    });
    s = s.replace(/[\s ​-‏‪-‮⁠﻿]+/g, "");
    return s.toUpperCase();
}

/**
 * First row whose `field` normalises to the same key as `value` (excluding `excludeId`), or null.
 * `rows` is the (small) master-data list, e.g. SELECT id, vehicleCode, regNo FROM vehicles.
 */
export function findDuplicateByKey(rows, field, value, excludeId = null) {
    const key = normalizeDupKey(value);
    if (!key) return null;
    for (const row of rows || []) {
        if (excludeId !== null && excludeId !== undefined && Number(row.id) === Number(excludeId)) continue;
        if (normalizeDupKey(row[field]) === key) return row;
    }
    return null;
}

/** true when a mysql2 error is a duplicate-key violation (ER_DUP_ENTRY / errno 1062). */
export function isDupEntryError(err) {
    return err?.code === "ER_DUP_ENTRY" || err?.errno === 1062;
}

// ---------------------------------------------------------------------------------------------
// Assignment double-submit guard
// ---------------------------------------------------------------------------------------------

const day = (d) => (d ? toLocalDateStr(d) : "");
const hhmm = (t) => (t ? String(t).slice(0, 5) : "");

// Detour children mirror their parent's dates/shift (and a create payload's children carry none),
// so children are fingerprinted by resource only.
function leafSignature(b, withDates = true) {
    const type = b.blockType || "VEHICLE";
    // A VEHICLE block's operatorId only counts when withOperator is on (availability.js rule).
    const operatorLive = !!b.operatorId && (type !== "VEHICLE" || !!b.withOperator);
    return [
        type, b.vehicleId || 0, operatorLive ? b.operatorId : 0, b.materialId || 0, b.labourTypeId || 0,
        b.detourTemplateId || 0, withDates ? day(b.startDate) : "", withDates ? day(b.endDate) : "",
        withDates && b.isTimedShift ? `${hhmm(b.shiftStartTime)}/${Number(b.shiftDurationHours) || 0}` : "",
    ].join("|");
}

/**
 * Order-independent fingerprint of an assignment's blocks. Works on the create payload
 * (blocks[].detourChildren) and on DB rows (children carry detourBlockId) alike.
 */
export function assignmentBlocksSignature(blocks) {
    const list = blocks || [];
    const hasParentLinks = list.some((b) => b.detourBlockId);
    let tops;
    let childrenOf;
    if (hasParentLinks) {
        tops = list.filter((b) => !b.detourBlockId);
        childrenOf = (b) => list.filter((c) => c.detourBlockId === b.id);
    } else {
        tops = list;
        childrenOf = (b) => b.detourChildren || [];
    }
    return tops
        .map((b) => {
            const kids = childrenOf(b).map((c) => leafSignature(c, false)).sort();
            return kids.length ? `${leafSignature(b)}[${kids.join(",")}]` : leafSignature(b);
        })
        .sort()
        .join(";");
}

/**
 * Double-click / double-submit guard for assignment CREATE. Run inside the create transaction
 * AFTER the resource row locks (so the first request's commit is visible) and before inserting.
 * Rejects only an assignment that is identical (same customer/project/internal flag/dates/status/
 * billing cycle AND same resource blocks) to one created within the last `windowSeconds` seconds;
 * a different resource, date or customer is never affected. Throws AppError(409).
 */
export async function assertNoRecentDuplicateAssignment(tx, parsed, windowSeconds = 15) {
    const [recent] = await tx.execute(
        `SELECT id, assignmentCode FROM \`assignments\`
         WHERE createdAt >= DATE_SUB(NOW(), INTERVAL ? SECOND)
           AND isInternal = ? AND customerId <=> ? AND projectId <=> ?
           AND DATE(startDate) = ? AND DATE(endDate) = ? AND billingCycle <=> ? AND status = ?`,
        [
            windowSeconds, parsed.isInternal ? 1 : 0, parsed.customerId ?? null, parsed.projectId ?? null,
            day(parsed.startDate), day(parsed.endDate), parsed.billingCycle ?? null, parsed.status,
        ]
    );
    if (!recent || recent.length === 0) return;
    const wanted = assignmentBlocksSignature(parsed.blocks);
    for (const row of recent) {
        const [blockRows] = await tx.execute(`SELECT * FROM \`assignment_blocks\` WHERE assignmentId = ?`, [row.id]);
        if (assignmentBlocksSignature(blockRows) === wanted) {
            throw new AppError(
                `An identical assignment (${row.assignmentCode}) was created a moment ago - this looks like a double submit, so no second copy was created. Open ${row.assignmentCode} instead, or change the dates/resources if you really need another booking.`,
                409
            );
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Expired vehicle registration (mirror of the UI rule)
// ---------------------------------------------------------------------------------------------

/**
 * The vehicle list API (api/vehicles) reports a vehicle as EXPIRED_REGISTRATION when
 * `registrationExpiry && new Date(registrationExpiry) < new Date()`, and the assignment form /
 * replace-vehicle modal only offer vehicles whose status is exactly ACTIVE. This is that exact
 * rule, server side.
 */
export function isRegistrationExpired(registrationExpiry, now = new Date()) {
    return !!registrationExpiry && new Date(registrationExpiry) < now;
}

/**
 * Rejects (409) newly selected vehicles with an expired registration. `vehicleIds` should
 * contain only vehicles being ADDED to a booking - a vehicle already on the assignment keeps
 * working (editing an existing booking must not start failing).
 */
export async function assertVehiclesRegistrationValid(executor, vehicleIds, now = new Date()) {
    const ids = [...new Set((vehicleIds || []).filter(Boolean).map(Number))];
    if (ids.length === 0) return;
    const run = (sql, params) => (typeof executor === "function" ? executor(sql, params) : executor.execute(sql, params));
    const [rows] = await run(
        `SELECT id, vehicleCode, regNo, registrationExpiry FROM \`vehicles\` WHERE id IN (${ids.map(() => "?").join(",")})`,
        ids
    );
    const expired = (rows || []).filter((v) => isRegistrationExpired(v.registrationExpiry, now));
    if (expired.length > 0) {
        const list = expired
            .map((v) => `${v.vehicleCode}${v.regNo ? ` (${v.regNo})` : ""} expired ${toLocalDateStr(v.registrationExpiry)}`)
            .join(", ");
        throw new AppError(`Cannot book a vehicle with an expired registration: ${list}. Renew the registration on the vehicle first.`, 409);
    }
}

// ---------------------------------------------------------------------------------------------
// Re-opening a COMPLETED assignment (status PATCH)
// ---------------------------------------------------------------------------------------------

/**
 * Turns an assignment's stored block rows into the payload shape validateAssignmentBlocks()
 * takes, as the blocks will stand once the assignment is live again.
 *  - Only STOPPED blocks stay inactive: the DB conflict queries treat every other block status
 *    (including a stray COMPLETED) as holding its resource, so the re-check must too.
 *  - Detour children are nested under their parent (children of a stopped parent are not
 *    independently stopped - the parent decides, as the generator does).
 *  - Legacy rows that would trip a required-field 400 (withOperator without an operator, a
 *    detour with no slots) are normalised/skipped: those are data problems, not a reason to
 *    refuse the re-open.
 */
export function buildReopenValidationBlocks(rows) {
    const list = rows || [];
    const status = (b) => (b.status === "STOPPED" ? "STOPPED" : "ACTIVE");
    const leaf = (b) => ({
        ...b,
        status: status(b),
        withOperator: !!b.withOperator && !!b.operatorId,
        includeWeekendsForAutoLogs: !!b.includeWeekendsForAutoLogs,
        isTimedShift: !!b.isTimedShift,
    });
    const out = [];
    for (const b of list.filter((r) => !r.detourBlockId)) {
        if ((b.blockType || "VEHICLE") === "DETOUR") {
            const kids = list.filter((c) => c.detourBlockId === b.id).map(leaf);
            if (kids.length === 0) continue;
            out.push({ ...leaf(b), detourChildren: kids });
        } else {
            out.push(leaf(b));
        }
    }
    return out;
}
