import mysql from "mysql2/promise";
import { cookies } from "next/headers";
import { getTenantDbConfig } from "./db-config";
import { isRetrySafeSql } from "./db-retry";
import { appendLogLine, appendLogLineToAll } from "./file-logging";
import { tenantAuditFile, entityActivityFile, isPerEntityType } from "./log-paths";

// Single pool for the standalone legacy database
let _pool = global._standalonePool || null;

if (process.env.NODE_ENV !== "production") {
    global._standalonePool = _pool;
}

function getPool() {
    if (!_pool) {
        const config = getTenantDbConfig();
        _pool = mysql.createPool({
            host: config.host,
            user: config.user,
            password: config.password,
            database: config.database,
            port: parseInt(config.port, 10),
            waitForConnections: true,
            connectionLimit: 15,
            maxIdle: 5,
            idleTimeout: 10000,
            queueLimit: 0,
            // Fail a connection attempt after 10s instead of hanging the request forever.
            connectTimeout: 10000,
            enableKeepAlive: true,
            keepAliveInitialDelay: 5000,
        });

        // Handle database pool errors to prevent process crashes in production
        _pool.on("error", (err) => {
            console.error("Database pool error occurred:", err);
        });

        if (process.env.NODE_ENV !== "production") global._standalonePool = _pool;
    }
    return _pool;
}

/**
 * Primary query function — executes against the standalone legacy database.
 * Auto-healing: Intercepts connection drops (ECONNRESET/PROTOCOL_CONNECTION_LOST) and retries once —
 * for read-only statements only (see db-retry.js); writes are never replayed.
 */
const RETRYABLE_DB_ERRORS = new Set([
    "ECONNRESET",
    "PROTOCOL_CONNECTION_LOST",
    "ETIMEDOUT",
    "EPIPE",
    "ER_CLIENT_INTERACTION_TIMEOUT",
]);

export async function dbTenant(sql, params = []) {
    const pool = getPool();
    try {
        return await pool.execute(sql, params);
    } catch (error) {
        if (RETRYABLE_DB_ERRORS.has(error.code) && isRetrySafeSql(sql)) {
            console.warn(`Database connection dropped (${error.code}). Retrying query once...`);
            await new Promise((resolve) => setTimeout(resolve, 200));
            return await pool.execute(sql, params);
        }
        throw error;
    }
}

dbTenant.query = async (sql, params = []) => {
    const pool = getPool();
    try {
        const [rows] = await pool.query(sql, params);
        return [rows];
    } catch (error) {
        if (RETRYABLE_DB_ERRORS.has(error.code) && isRetrySafeSql(sql)) {
            console.warn(`Database connection dropped (${error.code}) during query. Retrying once...`);
            await new Promise((resolve) => setTimeout(resolve, 200));
            const [rows] = await pool.query(sql, params);
            return [rows];
        }
        throw error;
    }
};

dbTenant.queryOne = async (sql, params = []) => {
    const pool = getPool();
    try {
        const [rows] = await pool.execute(sql, params);
        return rows.length > 0 ? rows[0] : null;
    } catch (error) {
        if (RETRYABLE_DB_ERRORS.has(error.code) && isRetrySafeSql(sql)) {
            console.warn(`Database connection dropped (${error.code}) during queryOne. Retrying once...`);
            await new Promise((resolve) => setTimeout(resolve, 200));
            const [rows] = await pool.execute(sql, params);
            return rows.length > 0 ? rows[0] : null;
        }
        throw error;
    }
};

export const db = dbTenant;

/**
 * Executes a transaction on the standalone database.
 */
export async function withTenantTransaction(callback) {
    const pool = getPool();
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const result = await callback(connection);
        await connection.commit();
        return result;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

// Cross-process mutual exclusion via a MySQL named lock (GET_LOCK is held by one connection and
// released automatically if that connection / process dies). Returns { release() } when the lock
// was obtained, or null when another process currently holds it (does not wait). Errors talking
// to MySQL propagate to the caller.
export async function acquireNamedLock(name) {
    const pool = getPool();
    const connection = await pool.getConnection();
    let got = false;
    try {
        const [rows] = await connection.query("SELECT GET_LOCK(?, 0) AS got", [name]);
        got = Number(rows?.[0]?.got) === 1;
    } catch (error) {
        connection.release();
        throw error;
    }
    if (!got) {
        connection.release();
        return null;
    }
    return {
        release: async () => {
            try {
                await connection.query("SELECT RELEASE_LOCK(?)", [name]);
            } catch (error) {
                // Connection died: MySQL already dropped the lock with the session.
            } finally {
                connection.release();
            }
        },
    };
}

/**
 * Audit logging for tenant operations.
 */
export async function logTenantActivity({
    subdomain,
    action,
    entityType,
    entityId,
    description,
}) {
    try {
        let actorId = null;
        let actorEmail = null;
        try {
            const cookieStore = await cookies();
            const sessionToken = cookieStore.get("session")?.value;
            if (sessionToken) {
                const { verifyToken } = await import("./jwt");
                const session = await verifyToken(sessionToken);
                if (session?.userId) actorId = Number(session.userId);
                if (session?.email) actorEmail = String(session.email);
            }
        } catch { }

        const entry = {
            ts: new Date().toISOString(),
            actor: { userId: actorId, email: actorEmail, scope: "tenant", auto: false },
            action,
            entityType: entityType?.toUpperCase(),
            entityId: Number(entityId) || 0,
            description,
        };

        const targets = [tenantAuditFile()];
        if (entityType && isPerEntityType(entityType) && entityId) {
            targets.push(entityActivityFile(entityType.toUpperCase(), entityId));
        }
        await appendLogLineToAll(targets, entry);
    } catch (error) {
        console.error("logTenantActivity failed:", error);
    }
}

// Compatibility Proxy for Legacy Db Calls
const createDbProxy = (dbFn) => {
    const proxyFn = new Proxy({}, {
        get: (target, modelName) => {
            if (modelName === '$transaction') {
                return async (callbackOrArray) => {
                    if (Array.isArray(callbackOrArray)) {
                        // Array form receives promises that are already running on separate pool
                        // connections, so it can never be atomic. Fail loudly instead of
                        // pretending (use withTenantTransaction / the callback form).
                        throw new Error("$transaction([...]) array form is not supported by the Db shim; use withTenantTransaction() or the callback form.");
                    }
                    return withTenantTransaction(async (tx) => {
                        const txProxy = createDbProxy(async (sql, params) => tx.execute(sql, params));
                        return callbackOrArray(txProxy);
                    });
                };
            }
            return new Proxy({}, {
                get: (modelTarget, methodName) => {
                    return async (args) => {
                        const tableName = tableMap[modelName] || modelName;
                        assertShimArgsSupported(modelName, methodName, args);
                        if (methodName === 'findMany') {
                            let sql = `SELECT * FROM \`${tableName}\``;
                            const params = [];
                            if (args?.where) {
                                const whereParts = buildWhereClause(args.where, params);
                                if (whereParts) sql += " WHERE " + whereParts;
                            }
                            if (args?.orderBy) {
                                const orderByArr = Array.isArray(args.orderBy) ? args.orderBy : [args.orderBy];
                                const orderParts = orderByArr.map(ob => {
                                    const field = Object.keys(ob)[0];
                                    const dir = String(ob[field]).toUpperCase();
                                    return `\`${field}\` ${dir}`;
                                });
                                sql += ` ORDER BY ${orderParts.join(", ")}`;
                            }
                            if (args?.take) sql += ` LIMIT ${parseInt(args.take)}`;
                            if (args?.skip) sql += ` OFFSET ${parseInt(args.skip)}`;
                            const [rows] = await dbFn(sql, params);
                            return rows;
                        }
                        if (methodName === 'findUnique' || methodName === 'findFirst') {
                            let sql = `SELECT * FROM \`${tableName}\``;
                            const params = [];
                            if (args?.where) {
                                const whereParts = buildWhereClause(args.where, params);
                                if (whereParts) sql += " WHERE " + whereParts;
                            }
                            sql += " LIMIT 1";
                            const [rows] = await dbFn(sql, params);
                            return rows && rows.length > 0 ? rows[0] : null;
                        }
                        if (methodName === 'count') {
                            let sql = `SELECT COUNT(*) as count FROM \`${tableName}\``;
                            const params = [];
                            if (args?.where) {
                                const whereParts = buildWhereClause(args.where, params);
                                if (whereParts) sql += " WHERE " + whereParts;
                            }
                            const [rows] = await dbFn(sql, params);
                            return rows[0]?.count || 0;
                        }
                        if (methodName === 'create') {
                            const data = flattenData(args.data);
                            const keys = Object.keys(data);
                            const values = Object.values(data);
                            const sql = `INSERT INTO \`${tableName}\` (\`${keys.join('`, `')}\`) VALUES (${keys.map(() => '?').join(', ')})`;
                            const [result] = await dbFn(sql, values);
                            const [rows] = await dbFn(`SELECT * FROM \`${tableName}\` WHERE id = ? LIMIT 1`, [result.insertId]);
                            return rows?.[0] || { id: result.insertId, ...data };
                        }
                        if (methodName === 'update') {
                            const data = flattenData(args.data);
                            const keys = Object.keys(data);
                            const values = Object.values(data);
                            const whereParams = [];
                            const whereParts = buildWhereClause(args.where, whereParams);
                            const setClause = keys.map(k => `\`${k}\` = ?`).join(', ');
                            await dbFn(`UPDATE \`${tableName}\` SET ${setClause} WHERE ${whereParts}`, [...values, ...whereParams]);
                            const refetchParams = [];
                            const refetchWhere = buildWhereClause(args.where, refetchParams);
                            const [rows] = await dbFn(`SELECT * FROM \`${tableName}\` WHERE ${refetchWhere} LIMIT 1`, refetchParams);
                            return rows?.[0] || { ...data, ...args.where };
                        }
                        if (methodName === 'upsert') {
                            const data = flattenData({ ...args.create, ...args.update });
                            const keys = Object.keys(data);
                            const values = Object.values(data);
                            const updateSet = keys.map(k => `\`${k}\` = VALUES(\`${k}\`)`).join(', ');
                            const sql = `INSERT INTO \`${tableName}\` (\`${keys.join('`, `')}\`) VALUES (${keys.map(() => '?').join(', ')})
                                         ON DUPLICATE KEY UPDATE ${updateSet}`;
                            const [result] = await dbFn(sql, values);
                            const whereParams = [];
                            const whereParts = buildWhereClause(args.where, whereParams);
                            const [rows] = await dbFn(`SELECT * FROM \`${tableName}\` WHERE ${whereParts} LIMIT 1`, whereParams);
                            return rows?.[0] || { id: result.insertId, ...data };
                        }
                        if (methodName === 'delete') {
                            const whereParams = [];
                            const whereParts = buildWhereClause(args.where, whereParams);
                            await dbFn(`DELETE FROM \`${tableName}\` WHERE ${whereParts}`, whereParams);
                            return args.where;
                        }
                        if (methodName === 'deleteMany') {
                            if (!args?.where || Object.keys(args.where).length === 0) {
                                await dbFn(`DELETE FROM \`${tableName}\``, []);
                            } else {
                                const whereParams = [];
                                const whereParts = buildWhereClause(args.where, whereParams);
                                await dbFn(`DELETE FROM \`${tableName}\` WHERE ${whereParts}`, whereParams);
                            }
                            return { count: 0 };
                        }
                        if (methodName === 'updateMany') {
                            const data = flattenData(args.data);
                            const keys = Object.keys(data);
                            const values = Object.values(data);
                            const whereParams = [];
                            const whereParts = buildWhereClause(args.where || {}, whereParams);
                            const setClause = keys.map(k => `\`${k}\` = ?`).join(', ');
                            const sql = whereParts
                                ? `UPDATE \`${tableName}\` SET ${setClause} WHERE ${whereParts}`
                                : `UPDATE \`${tableName}\` SET ${setClause}`;
                            const [result] = await dbFn(sql, [...values, ...whereParams]);
                            return { count: result.affectedRows || 0 };
                        }
                        if (methodName === 'aggregate') {
                            if (args._sum) {
                                const field = Object.keys(args._sum)[0];
                                let sql = `SELECT SUM(\`${field}\`) as _sum FROM \`${tableName}\``;
                                const params = [];
                                if (args?.where) {
                                    const whereParts = buildWhereClause(args.where, params);
                                    if (whereParts) sql += " WHERE " + whereParts;
                                }
                                const [rows] = await dbFn(sql, params);
                                return { _sum: { [field]: rows[0]?._sum || 0 } };
                            }
                        }
                        throw new Error(`Db method ${methodName} on ${modelName} not implemented in shim.`);
                    };
                }
            });
        }
    });
    return proxyFn;
};

function flattenData(data) {
    const result = {};
    for (const [key, value] of Object.entries(data || {})) {
        if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
            if (value.connect || value.disconnect || value.create || value.createMany || value.set || value.update) {
                if (value.connect?.id !== undefined) {
                    result[`${key}Id`] = value.connect.id;
                }
            } else {
                result[key] = value;
            }
        } else if (value !== undefined) {
            result[key] = value;
        }
    }
    return result;
}

const SUPPORTED_WHERE_OPERATORS = new Set(['gte', 'lte', 'gt', 'lt', 'contains', 'not', 'in', 'notIn', 'mode']);

// The shim only translates flat scalar `where`, `orderBy`, `take`/`skip`. Anything else that
// Prisma would honour (relation `include`, nested `select`, `OR`/`AND`/`NOT`, `distinct`,
// `cursor`, `groupBy`...) used to be dropped silently and returned wrong/partial data
// (e.g. `include: { documents: true }` left `vehicle.documents` undefined). Throw instead.
// Plain `select` is tolerated: the shim returns all columns, a harmless superset.
function assertShimArgsSupported(modelName, methodName, args) {
    if (!args || typeof args !== 'object') return;
    const unsupportedKeys = ['include', 'distinct', 'cursor', 'having', 'by', '_count', '_avg', '_min', '_max'];
    for (const k of unsupportedKeys) {
        if (args[k] !== undefined) {
            throw new Error(`Db shim: "${k}" is not supported (${modelName}.${methodName}); write a raw dbTenant() query with JOINs instead.`);
        }
    }
    if (args.select && typeof args.select === 'object') {
        for (const [field, v] of Object.entries(args.select)) {
            if (v && typeof v === 'object') {
                throw new Error(`Db shim: nested select on "${field}" is not supported (${modelName}.${methodName}); use a raw dbTenant() query.`);
            }
        }
    }
}

function buildWhereClause(where, params) {
    if (!where || Object.keys(where).length === 0) return '';
    const parts = [];
    for (const [key, value] of Object.entries(where)) {
        if (key === 'OR' || key === 'AND' || key === 'NOT') {
            // Previously skipped silently, which widened the query to ignore the filter.
            throw new Error(`Db shim does not support "${key}" in where; write a raw dbTenant() query instead.`);
        }
        if (value === null) {
            parts.push(`\`${key}\` IS NULL`);
        } else if (typeof value === 'object' && !(value instanceof Date)) {
            if (value.gte !== undefined) { parts.push(`\`${key}\` >= ?`); params.push(value.gte); }
            if (value.lte !== undefined) { parts.push(`\`${key}\` <= ?`); params.push(value.lte); }
            if (value.gt !== undefined) { parts.push(`\`${key}\` > ?`); params.push(value.gt); }
            if (value.lt !== undefined) { parts.push(`\`${key}\` < ?`); params.push(value.lt); }
            if (value.contains !== undefined) { parts.push(`\`${key}\` LIKE ?`); params.push(`%${value.contains}%`); }
            if (value.not !== undefined) { parts.push(`\`${key}\` != ?`); params.push(value.not); }
            if (value.in !== undefined) {
                parts.push(`\`${key}\` IN (${value.in.map(() => '?').join(',')})`);
                params.push(...value.in);
            }
            if (value.notIn !== undefined) {
                parts.push(`\`${key}\` NOT IN (${value.notIn.map(() => '?').join(',')})`);
                params.push(...value.notIn);
            }
            const unsupported = Object.keys(value).filter((op) => !SUPPORTED_WHERE_OPERATORS.has(op));
            if (unsupported.length > 0 || Array.isArray(value)) {
                throw new Error(`Db shim does not support where operator(s) [${unsupported.join(", ") || "array"}] on "${key}"; write a raw dbTenant() query instead.`);
            }
        } else {
            parts.push(`\`${key}\` = ?`);
            params.push(value);
        }
    }
    return parts.join(' AND ');
}

const tableMap = {
    user: 'users', 
    role: 'roles', 
    tenant: 'tenants', 
    vehicle: 'vehicles',
    maintenance: 'maintenances', 
    maintenanceType: 'maintenance_types',
    permission: 'permissions',
    apiKey: 'api_keys',
    invoice: 'invoices', 
    assignment: 'assignments',
    project: 'projects', 
    operator: 'operators', 
    client: 'customers',
    expense: 'expenses', 
    timeLog: 'daily_time_logs', 
    timesheet: 'timesheets',
    dailyTimeLog: 'daily_time_logs',
};

export const dbQuery = createDbProxy(dbTenant);
export const masterDb = createDbProxy(dbTenant);
export const getClientDb = () => createDbProxy(dbTenant);

// Compatibility shims for code not yet migrated away from multi-tenant signatures
export function getTenantPool() { return getPool(); }
export async function getSubdomain() { return "standalone"; }
