import { dbTenant } from "@/app/lib/db";
import { toIsoDate } from "./core";

/** Case-insensitive lookup key. */
export const key = (s) => String(s ?? "").trim().toLowerCase();

/**
 * Loads `SELECT id, name FROM ...` style rows into a case-insensitive name -> id map,
 * plus the ordered list of names (used for the Instructions sheet and sample rows).
 */
export async function loadNameMap(sql, params = []) {
    const [rows] = await dbTenant(sql, params);
    const map = new Map();
    const names = [];
    for (const r of rows || []) {
        if (!map.has(key(r.name))) {
            map.set(key(r.name), r.id);
            names.push(r.name);
        }
    }
    return { map, names };
}

/** Set of lower-cased values of one column, for duplicate detection. */
export async function loadExistingSet(sql, params = []) {
    const [rows] = await dbTenant(sql, params);
    return new Set((rows || []).map((r) => key(r.v)).filter(Boolean));
}

/** Resolves a lookup cell against a map from loadNameMap; returns null when the cell is empty. */
export function resolveName(lookup, value, column, errors) {
    if (value === null || value === undefined || value === "") return null;
    const id = lookup.map.get(key(value));
    if (id === undefined) {
        errors.push({ column, message: `${column} "${value}" was not found — use one of the values listed on the Instructions sheet` });
        return null;
    }
    return id;
}

/**
 * Date column -> "YYYY-MM-DD" for export. mysql2 returns DATETIME as a local-time Date, so read the
 * local calendar fields (same convention as shift-utils.js). This is right both for rows stored at
 * local midnight and for rows written by the POST routes via new Date("YYYY-MM-DD") (UTC midnight,
 * i.e. mid-morning local on a UTC+4 host).
 */
export function dateOut(d) {
    if (!d) return "";
    return toIsoDate(d instanceof Date ? d : new Date(d)) ?? "";
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmail = (s) => EMAIL_RE.test(String(s));
