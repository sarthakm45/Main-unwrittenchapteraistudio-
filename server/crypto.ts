import crypto from "crypto";

const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

let fallbackSigningKey: Buffer | null = null;
function getSigningKey(): Buffer {
  const raw = process.env.SESSION_SECRET;
  if (raw && raw.length >= 16) {
    return crypto.createHash("sha256").update(raw).digest();
  }
  if (!fallbackSigningKey) {
    fallbackSigningKey = crypto.randomBytes(32);
  }
  return fallbackSigningKey;
}

export function hashPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

export function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHash, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/** Cryptographically secure single-session password formatted as XXXX-XXXX-XXXX-XXXX */
export function generateSessionPassword(): string {
  const bytes = crypto.randomBytes(16);
  let raw = "";
  for (let i = 0; i < 16; i++) {
    raw += PASSWORD_ALPHABET[bytes[i] % PASSWORD_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

export function signClosedMarker(sessionId: string): string {
  const payload = Buffer.from(JSON.stringify({ s: sessionId, c: 1 }), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getSigningKey()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyClosedMarker(cookieVal: string | undefined): string | null {
  if (!cookieVal) return null;
  const parts = cookieVal.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac("sha256", getSigningKey()).update(payload).digest("base64url");
  try {
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { s?: string; c?: number };
    return parsed.c === 1 && typeof parsed.s === "string" ? parsed.s : null;
  } catch {
    return null;
  }
}

export function normalizeCodeInput(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, "");
}
