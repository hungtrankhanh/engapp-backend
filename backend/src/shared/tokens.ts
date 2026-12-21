// Tester tokens (docs/ARCHITECTURE.md §6): base64url(JSON claims) "." base64url(HMAC-SHA256), signed
// with the key in /engapp/token-signing-key. They last 24 hours; tokenVersion lets a reset end them sooner.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export interface TokenClaims {
  sub: string; // username
  ver: number; // the tester's tokenVersion when it was signed
  iat: number; // seconds
  exp: number; // seconds
}

export type TokenCheck = { ok: true; claims: TokenClaims } | { ok: false; reason: "bad_token" | "expired" };

export const tokenLifetimeSeconds = 24 * 60 * 60;

export function newSigningKey(): string {
  return randomBytes(32).toString("base64url");
}

const mac = (payload: string, key: string) => createHmac("sha256", Buffer.from(key, "base64url")).update(payload).digest();

export function signToken(sub: string, ver: number, key: string, now: Date): { token: string; expiresAt: Date } {
  const iat = Math.floor(now.getTime() / 1000);
  const claims: TokenClaims = { sub, ver, iat, exp: iat + tokenLifetimeSeconds };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return { token: `${payload}.${mac(payload, key).toString("base64url")}`, expiresAt: new Date(claims.exp * 1000) };
}

function isClaims(value: unknown): value is TokenClaims {
  if (typeof value !== "object" || value === null) return false;
  const c = value as Record<string, unknown>;
  return typeof c["sub"] === "string" && Number.isInteger(c["ver"]) && Number.isInteger(c["iat"]) && Number.isInteger(c["exp"]);
}

export function readToken(token: string, key: string, now: Date): TokenCheck {
  const bad = { ok: false, reason: "bad_token" } as const;
  const parts = token.split(".");
  if (parts.length !== 2) return bad;
  const [payload, signature] = parts as [string, string];
  const given = Buffer.from(signature, "base64url");
  const expected = mac(payload, key);
  // base64url decoding ignores stray characters, so compare the text form too.
  if (given.length !== expected.length || !timingSafeEqual(given, expected) || signature !== expected.toString("base64url")) return bad;

  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return bad;
  }
  if (!isClaims(claims)) return bad;
  if (now.getTime() / 1000 >= claims.exp) return { ok: false, reason: "expired" };
  return { ok: true, claims };
}
