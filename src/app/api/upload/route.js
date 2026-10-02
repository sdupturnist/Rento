import { NextResponse } from "next/server";
import { getSession } from "@/app/lib/auth";
import { buildUploadUrl, getDbScope, sanitizeRelativeFolder } from "@/app/lib/file-storage";
import { buildStoredUploadName, validateUploadedBuffer } from "@/app/lib/upload-security";
import { logActivity } from "@/app/lib/logger";
import { saveFile } from "@/app/lib/storage";
import { buildStorageKey } from "@/app/lib/storage/keys";
import { canUseUploadFolder } from "@/app/lib/upload-permissions";
import { getStorageUsageStats, getMaxStorageBytes } from "@/app/lib/storage/usage-tracker";

export async function POST(request) {
    const session = await getSession();
    if (!session)
        return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const data = await request.formData();
    const file = data.get("file");
    const folder = data.get("folder")?.trim() || "";
    if (!file) {
        return NextResponse.json({ message: "No file uploaded" }, { status: 400 });
    }
    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    const MAX_SIZE = Number(process.env.MAX_UPLOAD_BYTES || 10 * 1024 * 1024);
    if (buffer.length > MAX_SIZE) {
        return NextResponse.json({ message: "File too large" }, { status: 413 });
    }

    try {
        validateUploadedBuffer({ fileName: file.name, fileType: file.type, buffer, purpose: "general" });
    } catch (error) {
        const message = error?.message || "Unsupported file type";
        const status = message.includes("forbidden") ? 403 : 415;
        return NextResponse.json({ message }, { status });
    }

    const maxStorageBytes = getMaxStorageBytes();
    if (maxStorageBytes !== null) {
        const { bytesUsed } = await getStorageUsageStats();
        if (Number(bytesUsed) + buffer.length > maxStorageBytes) {
            return NextResponse.json(
                { message: `Storage limit reached: this instance allows up to ${Math.round(maxStorageBytes / (1024 * 1024))} MB.` },
                { status: 507 }
            );
        }
    }

    const filename = buildStoredUploadName(file.name || "upload");
    const scope = getDbScope();
    const safeFolder = sanitizeRelativeFolder(folder);

    // RBAC by folder: the first folder segment maps to a module (vehicle -> Vehicles, ...) and the
    // caller needs Add/Edit on it. "branding/" is served publicly (no session check) and unknown
    // folders fall back to Settings/Edit, the same permission that actually changing branding needs.
    if (!(await canUseUploadFolder(session, safeFolder))) {
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }

    await saveFile({ key: buildStorageKey(safeFolder, filename), buffer, contentType: file.type });

    const fileUrl = buildUploadUrl(scope, safeFolder, filename);
    await logActivity("FILE", 0, "UPLOAD", `File uploaded: ${file.name} → ${fileUrl}`);
    return NextResponse.json({ url: fileUrl });
}
