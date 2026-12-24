// Small, dependency-light security helpers. No database or framework imports,
// so they can be unit tested directly.
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { SignJWT, decodeJwt, jwtVerify } from "jose";

export const MAX_MESSAGE_LENGTH = 1000;
export const VISITOR_COOKIE = "visitor_session";
export const VISITOR_TTL_SECONDS = 60 * 60 * 24;

/** Signing key for all cookies. Deliberately separate from any login password. */
export function sessionSecret(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET must be set to at least 32 random characters");
  }
  return new TextEncoder().encode(secret);
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/** Keyed hash of the caller's IP, so raw addresses are never stored. */
export function hashClient(headers: Headers): string {
  // Vercel sets these itself; behind another host, make sure the proxy overwrites them.
  const ip =
    headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  return createHmac("sha256", sessionSecret()).update(ip).digest("hex").slice(0, 16);
}

/** Ties a session to the current password, so changing it signs everyone out. */
export function passwordVersion(password: string | undefined): string {
  return createHmac("sha256", sessionSecret()).update(password ?? "").digest("hex").slice(0, 16);
}

export function newVisitorId(clientHash: string): string {
  return `web_${clientHash}_${randomUUID()}`;
}

export function signToken(claims: Record<string, string>, audience: string, ttlSeconds: number) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(audience)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + ttlSeconds)
    .sign(sessionSecret());
}

/** The unique ID of an already-verified token, used to revoke it. */
export function tokenId(token: string): string | undefined {
  return decodeJwt(token).jti;
}

export async function verifyToken(token: string | undefined, audience: string) {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, sessionSecret(), {
      audience,
      algorithms: ["HS256"],
    });
    return payload;
  } catch {
    return null;
  }
}

export async function readVisitorId(token: string | undefined): Promise<string | null> {
  const payload = await verifyToken(token, "visitor");
  return typeof payload?.sid === "string" ? payload.sid : null;
}

/** Returns the trimmed message, or an error suitable for showing to the caller. */
export function parseMessage(body: unknown): { message: string } | { error: string } {
  const raw = (body as { message?: unknown } | null)?.message;
  if (typeof raw !== "string" || !raw.trim()) return { error: "message is required" };
  if (raw.length > MAX_MESSAGE_LENGTH) {
    return { error: `Please keep messages under ${MAX_MESSAGE_LENGTH} characters.` };
  }
  return { message: raw.trim() };
}
