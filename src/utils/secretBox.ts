import crypto from "node:crypto";
import { config } from "../config";

// Encrypts settings secrets (SMTP password, Turnstile secret key) at rest
// with AES-256-GCM, keyed off JWT_SECRET, so a leaked database dump alone
// doesn't leak the mail account password. Rotating JWT_SECRET makes stored
// secrets undecryptable: they then read back as "not set" and must be
// entered again in Settings.
const VERSION = "v1";

function key(): Buffer {
  return crypto.createHash("sha256").update(`adms-settings-secret:${config.jwtSecret}`).digest();
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}

// Null for a missing value or one that can't be decrypted (wrong key,
// tampered, unknown format).
export function decryptSecret(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const [version, iv, tag, ct] = stored.split(":");
  if (version !== VERSION || !iv || !tag || ct === undefined) return null;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(ct, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
