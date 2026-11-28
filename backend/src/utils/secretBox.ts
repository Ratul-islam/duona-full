import crypto from "node:crypto";
import { env } from "../config/env.js";

// For secrets the server has to read back later, such as a board's QR secret (shown to its owner). Passwords and
// tokens are only ever hashed. AES-256-GCM, so a stored value that was tampered with doesn't open.
const key = Buffer.from(
  crypto.hkdfSync("sha256", env.DEVICE_QR_KEY ?? env.JWT_ACCESS_SECRET, "", "duonamic:secret-box:v1", 32)
);

/** `iv.tag.ciphertext`, each base64url. */
export function sealSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")).join(".");
}

/** The sealed value, or null when there's none or it can't be opened (for example, the key has changed). */
export function openSecret(sealed: string | null | undefined): string | null {
  if (!sealed) return null;
  try {
    const [iv, tag, data] = sealed.split(".").map((part) => Buffer.from(part, "base64url"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
