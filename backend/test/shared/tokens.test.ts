import { describe, expect, test } from "vitest";
import { newSigningKey, readToken, signToken, tokenLifetimeSeconds } from "../../src/shared/tokens";

const key = newSigningKey();
const now = new Date("2026-12-21T09:00:00Z");
const later = (seconds: number) => new Date(now.getTime() + seconds * 1000);

describe("tester tokens", () => {
  test("a new signing key is 32 random bytes, different each time", () => {
    expect(Buffer.from(key, "base64url")).toHaveLength(32);
    expect(newSigningKey()).not.toBe(key);
  });

  test("a signed token reads back its tester and version until it expires 24 hours later", () => {
    const { token, expiresAt } = signToken("lan", 3, key, now);
    expect(tokenLifetimeSeconds).toBe(86_400);
    expect(expiresAt.toISOString()).toBe("2026-12-22T09:00:00.000Z");

    expect(readToken(token, key, later(86_399))).toEqual({
      ok: true,
      claims: { sub: "lan", ver: 3, iat: now.getTime() / 1000, exp: now.getTime() / 1000 + 86_400 },
    });
    expect(readToken(token, key, later(86_400))).toEqual({ ok: false, reason: "expired" });
  });

  test("a changed payload, another key, or a malformed token is refused as bad_token", () => {
    const { token } = signToken("lan", 1, key, now);
    const [, signature] = token.split(".");
    const forged = `${Buffer.from(JSON.stringify({ sub: "admin", ver: 1, iat: 0, exp: 9e9 })).toString("base64url")}.${signature}`;

    for (const bad of [forged, signToken("lan", 1, newSigningKey(), now).token, "", "abc", "a.b.c", `${token}x`, "e30.e30"]) {
      expect(readToken(bad, key, now)).toEqual({ ok: false, reason: "bad_token" });
    }
  });
});
