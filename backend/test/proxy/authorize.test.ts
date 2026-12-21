import { describe, expect, test } from "vitest";
import { authorizeTester } from "../../src/proxy/authorize";
import { hashPassword } from "../../src/shared/passwords";
import { newSigningKey, signToken } from "../../src/shared/tokens";
import { memoryTesterStore } from "../helpers";

const now = new Date("2026-12-21T09:00:00Z");

async function setup() {
  const { store } = memoryTesterStore();
  await store.create("lan", await hashPassword("x"), now);
  const key = newSigningKey();
  const authorize = (authorization?: string, at = now) =>
    authorizeTester(
      { method: "POST", path: "/ai/x", query: "", headers: authorization === undefined ? {} : { authorization }, body: undefined, requestId: "r" },
      { testers: store, signingKey: async () => key, now: () => at },
    );
  const token = (sub = "lan", ver = 1, signingKey = key) => signToken(sub, ver, signingKey, now).token;
  return { store, authorize, token };
}

describe("authorizeTester", () => {
  test("a valid token names the active tester", async () => {
    const { authorize, token } = await setup();
    const result = await authorize(`Bearer ${token()}`);
    expect(result.ok && result.tester.username).toBe("lan");
  });

  test("no token, a bad token, an expired token, a reset password or a deleted tester are refused with 401", async () => {
    const { store, authorize, token } = await setup();
    const valid = token();

    expect(await authorize()).toEqual({ ok: false, status: 401, reason: "no_token" });
    expect(await authorize(valid)).toEqual({ ok: false, status: 401, reason: "no_token" });
    expect(await authorize(`Bearer ${token("lan", 1, newSigningKey())}`)).toEqual({ ok: false, status: 401, reason: "bad_token" });
    expect(await authorize(`Bearer ${valid}`, new Date(now.getTime() + 86_400_000))).toEqual({
      ok: false,
      status: 401,
      reason: "expired",
    });

    await store.resetPassword("lan", "scrypt$new");
    expect(await authorize(`Bearer ${valid}`)).toEqual({ ok: false, status: 401, reason: "revoked" });
    expect((await authorize(`Bearer ${token("lan", 2)}`)).ok).toBe(true);

    await store.delete("lan");
    expect(await authorize(`Bearer ${token("lan", 2)}`)).toEqual({ ok: false, status: 401, reason: "revoked" });
  });

  test("a disabled tester's token is refused with 403", async () => {
    const { store, authorize, token } = await setup();
    await store.setStatus("lan", "disabled");
    expect(await authorize(`Bearer ${token()}`)).toEqual({ ok: false, status: 403, reason: "disabled" });
  });
});
