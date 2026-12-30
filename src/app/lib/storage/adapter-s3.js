let clientPromise = null;

async function getClient() {
    if (!clientPromise) {
        clientPromise = import("@aws-sdk/client-s3").then((mod) => {
            const { S3Client } = mod;
            const endpoint = process.env.S3_ENDPOINT?.trim() || undefined;
            const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim() || undefined;
            const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim() || undefined;
            const client = new S3Client({
                region: process.env.S3_REGION?.trim() || "us-east-1",
                endpoint,
                forcePathStyle: !!endpoint,
                // Omit `credentials` entirely (not just leave fields undefined) when unset,
                // so the SDK's default provider chain can fall back to an EC2 instance
                // profile role instead of AWS SDK rejecting a static-but-empty credentials object.
                ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
            });
            return { mod, client };
        });
    }
    return clientPromise;
}

function getBucket() {
    const bucket = process.env.S3_BUCKET?.trim();
    if (!bucket) throw new Error("S3_BUCKET is not configured");
    return bucket;
}

function toObjectKey(key) {
    const prefix = process.env.S3_KEY_PREFIX?.trim().replace(/^\/+|\/+$/g, "");
    return prefix ? `${prefix}/${key}` : key;
}

export const s3Adapter = {
    async save({ key, buffer, contentType, abortSignal }) {
        const { mod, client } = await getClient();
        await client.send(
            new mod.PutObjectCommand({
                Bucket: getBucket(),
                Key: toObjectKey(key),
                Body: buffer,
                ContentType: contentType || undefined,
            }),
            { abortSignal }
        );
    },

    async read(key) {
        const { mod, client } = await getClient();
        const response = await client.send(
            new mod.GetObjectCommand({ Bucket: getBucket(), Key: toObjectKey(key) })
        );
        const bytes = await response.Body.transformToByteArray();
        return Buffer.from(bytes);
    },

    async delete(key) {
        const { mod, client } = await getClient();
        try {
            await client.send(
                new mod.DeleteObjectCommand({ Bucket: getBucket(), Key: toObjectKey(key) })
            );
        } catch (err) {
            if (err?.name !== "NoSuchKey") throw err;
        }
    },

    async exists(key) {
        const { mod, client } = await getClient();
        try {
            await client.send(
                new mod.HeadObjectCommand({ Bucket: getBucket(), Key: toObjectKey(key) })
            );
            return true;
        } catch {
            return false;
        }
    },

    async stat(key) {
        const { mod, client } = await getClient();
        try {
            const res = await client.send(
                new mod.HeadObjectCommand({ Bucket: getBucket(), Key: toObjectKey(key) })
            );
            return { exists: true, size: res.ContentLength || 0 };
        } catch {
            return { exists: false, size: 0 };
        }
    },

    // Full-scan byte total for the "Recalculate" action — a live
    // ListObjectsV2 sum under the (optional) S3_KEY_PREFIX, so drift from any
    // source (manual bucket changes, a crash mid-request) can be corrected.
    async usage(prefix = "") {
        const { mod, client } = await getClient();
        const bucket = getBucket();
        const objectPrefix = toObjectKey(prefix || "");
        let bytesUsed = 0;
        let fileCount = 0;
        let continuationToken;
        do {
            const response = await client.send(
                new mod.ListObjectsV2Command({
                    Bucket: bucket,
                    Prefix: objectPrefix,
                    ContinuationToken: continuationToken,
                })
            );
            for (const item of response.Contents || []) {
                bytesUsed += item.Size || 0;
                fileCount += 1;
            }
            continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
        } while (continuationToken);
        return { bytesUsed, fileCount };
    },

    async list(prefix = "") {
        const { mod, client } = await getClient();
        const bucket = getBucket();
        const basePrefix = process.env.S3_KEY_PREFIX?.trim().replace(/^\/+|\/+$/g, "");
        const objectPrefix = toObjectKey(prefix || "");
        const keys = [];
        let continuationToken;
        do {
            const response = await client.send(
                new mod.ListObjectsV2Command({
                    Bucket: bucket,
                    Prefix: objectPrefix,
                    ContinuationToken: continuationToken,
                })
            );
            for (const item of response.Contents || []) {
                let itemKey = item.Key;
                if (basePrefix && itemKey.startsWith(`${basePrefix}/`)) {
                    itemKey = itemKey.slice(basePrefix.length + 1);
                }
                keys.push(itemKey);
            }
            continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
        } while (continuationToken);
        return keys;
    },
};
