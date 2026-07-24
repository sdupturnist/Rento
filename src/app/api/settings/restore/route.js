import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { headers } from "next/headers";
import mysql from "mysql2/promise";
import { getSession } from "@/app/lib/auth";
import { verifySessionPermission } from "@/app/lib/permissions";
import { logActivity } from "@/app/lib/logger";
import { getTenantDbConfig } from "@/app/lib/db-config";
import { assertSafeDbName, importMysqlDatabaseFromFile, writeMysqlDefaultsFile } from "@/app/lib/mysql-cli";
import { extractZipBufferSafely } from "@/app/lib/zip-security";
import { deleteFile, listFiles, saveFile } from "@/app/lib/storage";

async function walkLocalDir(dir, prefix, out) {
    let entries;
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
        return;
    }
    for (const entry of entries) {
        const absPath = path.join(dir, entry.name);
        const relKey = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            await walkLocalDir(absPath, relKey, out);
        } else {
            out.push({ key: relKey, absPath });
        }
    }
}

export async function POST(req) {
    let tempDir = null;

    try {
        const session = await getSession();
        if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        // A full tenant DB restore is the most destructive operation in the system.
        // Restrict to users with explicit Settings:Edit (i.e. tenant admins), matching backup's gate.
        const canRestore = await verifySessionPermission(session, "Settings", "Edit");
        if (!canRestore) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const reqHeaders = await headers();
        const subdomain = reqHeaders.get("x-subdomain") || "rento";

        const dbConfig = getTenantDbConfig();
        const tenantDbName = dbConfig.database;
        assertSafeDbName(tenantDbName);

        const dbUser = dbConfig.user;
        const dbPass = dbConfig.password;
        const dbHost = dbConfig.host;
        const dbPort = dbConfig.port;

        // Read uploaded files
        const data = await req.formData();
        const file = data.get("backupFile");
        const restoreDb = data.get("restoreDb") === "true";
        const restoreFiles = data.get("restoreFiles") === "true";

        if (!file) {
            return NextResponse.json({ error: "No backup file uploaded" }, { status: 400 });
        }
        if (!restoreDb && !restoreFiles) {
            return NextResponse.json({ error: "No components selected for restore." }, { status: 400 });
        }

        const buffer = Buffer.from(await file.arrayBuffer());
        const MAX_BACKUP_BYTES = Number(process.env.MAX_BACKUP_BYTES || 2 * 1024 * 1024 * 1024); // 2 GB
        if (buffer.length > MAX_BACKUP_BYTES) {
            return NextResponse.json({ error: "Backup file too large" }, { status: 413 });
        }

        tempDir = path.join(process.cwd(), "tmp", `tenant-restore-${subdomain}-${Date.now()}`);
        await fs.mkdir(tempDir, { recursive: true });

        // 1. Unzip
        const extractDir = path.join(tempDir, "extracted");
        await extractZipBufferSafely(buffer, extractDir);

        const sqlDumpPath = path.join(extractDir, "database.sql");
        const restoredFilesDir = path.join(extractDir, "files");

        if (restoreDb) {
            // 2. Validate SQL file exists
            try {
                await fs.access(sqlDumpPath);
            } catch {
                return NextResponse.json({ error: "Invalid Backup Zip: 'database.sql' not found." }, { status: 400 });
            }

            // 3. Drop & Recreate Tenant Database
            const connection = await mysql.createConnection({
                host: dbHost,
                user: dbUser,
                password: dbPass,
                port: parseInt(String(dbPort), 10),
            });
            await connection.query(`DROP DATABASE IF EXISTS \`${tenantDbName}\``);
            await connection.query(`CREATE DATABASE \`${tenantDbName}\``);
            await connection.end();

            const credsFilePath = await writeMysqlDefaultsFile(tempDir, {
                user: dbUser,
                password: dbPass,
                host: dbHost,
                port: dbPort,
            });
            await importMysqlDatabaseFromFile({
                defaultsFile: credsFilePath,
                dbName: tenantDbName,
                inputFile: sqlDumpPath,
            });
        }

        if (restoreFiles) {
            // 5. Replace stored files via the storage layer (works for local disk or S3)
            try {
                const hasRestoredFiles = await fs.stat(restoredFilesDir).then(() => true).catch(() => false);

                if (hasRestoredFiles) {
                    // Wipe everything currently in storage before restoring the backup
                    const existingKeys = await listFiles("");
                    await Promise.allSettled(existingKeys.map((key) => deleteFile(key)));

                    const restoredEntries = [];
                    await walkLocalDir(restoredFilesDir, "", restoredEntries);
                    for (const { key, absPath } of restoredEntries) {
                        const buffer = await fs.readFile(absPath);
                        await saveFile({ key, buffer });
                    }
                }
            } catch (fileErr) {
                console.warn("Issue replacing files during restore:", fileErr);
            }
        }

        // Final Audit
        await logActivity(subdomain, {
            userId: session.userId,
            entityType: 'SETTINGS',
            entityId: 0,
            action: 'RESTORE_COMPLETED',
            description: `Successfully restored tenant database and configurations for ${subdomain}`
        });

        return NextResponse.json({ success: true, message: "System restored successfully!" });

    } catch (error) {
        console.error("Tenant Restore Error:", error);
        return NextResponse.json({ error: "Failed to process the restore backup." }, { status: 500 });
    } finally {
        // Cleanup Temp Directory
        if (tempDir) {
            await fs.rm(tempDir, { recursive: true, force: true }).catch(() => { });
        }
    }
}
