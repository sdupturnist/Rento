import crypto from "crypto";

const IV_LENGTH = 12; // GCM's recommended nonce length

// Reads ENCRYPTION_KEY lazily (at call time, not module load) and refuses to fall back to a
// freshly-generated key — a random per-process key would make every existing ciphertext
// permanently undecryptable the moment the process restarts (PM2 restart, deploy, crash),
// silently and with no warning until someone tries to decrypt.
function getEncryptionKey() {
    const key = process.env.ENCRYPTION_KEY;
    if (!key) {
        throw new Error("ENCRYPTION_KEY is not configured — refusing to encrypt/decrypt with a throwaway key.");
    }
    return Buffer.from(key, "hex");
}

export function encrypt(text) {
    if (!text) return null;
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return iv.toString("hex") + ":" + authTag.toString("hex") + ":" + encrypted.toString("hex");
}

export function decrypt(text) {
    if (!text) return null;
    const [ivHex, authTagHex, encryptedHex] = text.split(":");
    const iv = Buffer.from(ivHex, "hex");
    const authTag = Buffer.from(authTagHex, "hex");
    const encryptedText = Buffer.from(encryptedHex, "hex");
    const decipher = crypto.createDecipheriv("aes-256-gcm", getEncryptionKey(), iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encryptedText), decipher.final()]);
    return decrypted.toString("utf8");
}
