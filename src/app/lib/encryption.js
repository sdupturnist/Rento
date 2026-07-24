import crypto from "crypto";

const IV_LENGTH = 16; // For AES, this is always 16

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
    let iv = crypto.randomBytes(IV_LENGTH);
    let cipher = crypto.createCipheriv("aes-256-cbc", getEncryptionKey(), iv);
    let encrypted = cipher.update(text);
    encrypted = Buffer.concat([encrypted, cipher.final()]);
    return iv.toString("hex") + ":" + encrypted.toString("hex");
}

export function decrypt(text) {
    if (!text) return null;
    let textParts = text.split(":");
    let iv = Buffer.from(textParts.shift(), "hex");
    let encryptedText = Buffer.from(textParts.join(":"), "hex");
    let decipher = crypto.createDecipheriv("aes-256-cbc", getEncryptionKey(), iv);
    let decrypted = decipher.update(encryptedText);
    decrypted = Buffer.concat([decrypted, decipher.final()]);
    return decrypted.toString();
}
