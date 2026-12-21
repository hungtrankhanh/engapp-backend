import { describe, expect, test } from "vitest";
import { readToken } from "../../src/shared/tokens";
import { lambdaId } from "../helpers";
import { password, proxyWith } from "./fixtures";

const body = (response: { body: string }) => JSON.parse(response.body) as Record<string, unknown>;

describe("POST /auth/login", () => {
  test("the right password gets a token valid for 24 hours", async () => {
    const proxy = await proxyWith({ username: "lan" });
    const response = await proxy.login("lan");

    expect(response.status).toBe(200);
    const { token, expiresAt } = body(response) as { token: string; expiresAt: string };
    expect(expiresAt).toBe("2026-12-22T09:00:00.000Z");
    expect(readToken(token, proxy.key, proxy.clock.now)).toMatchObject({ ok: true, claims: { sub: "lan", ver: 1 } });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  test.each([
    ["a wrong password", "lan", "WrongPassword1234567"],
    ["an unknown username", "nobody", password],
    ["a username in another case", "LAN", password],
  ])("%s gets the same 401", async (_case, username, pass) => {
    const proxy = await proxyWith({ username: "lan" });
    const response = await proxy.login(username, pass);

    expect(response.status).toBe(401);
    expect(body(response)).toEqual({ error: "wrong_credentials", requestId: lambdaId });
  });

  test("5 wrong passwords lock the tester; the 6th try, even right, gets 423 for 15 minutes", async () => {
    const proxy = await proxyWith({ username: "lan" });
    for (let i = 0; i < 5; i += 1) expect((await proxy.login("lan", "WrongPassword1234567")).status).toBe(401);

    const locked = await proxy.login("lan");
    expect(locked.status).toBe(423);
    expect(body(locked)).toEqual({ error: "locked", requestId: lambdaId });
    expect(locked.headers["retry-after"]).toBe("900");

    proxy.advance(14);
    expect((await proxy.login("lan")).status).toBe(423);
  });

  test("after 15 minutes the tester can sign in again and the count starts over", async () => {
    const proxy = await proxyWith({ username: "lan" });
    for (let i = 0; i < 5; i += 1) await proxy.login("lan", "WrongPassword1234567");
    proxy.advance(15);

    expect((await proxy.login("lan", "WrongPassword1234567")).status).toBe(401);
    expect(proxy.profiles.get("lan")).toMatchObject({ failedSignIns: 1 });
    expect((await proxy.login("lan")).status).toBe(200);
  });

  test("a right sign-in clears earlier failures", async () => {
    const proxy = await proxyWith({ username: "lan" });
    for (let i = 0; i < 4; i += 1) await proxy.login("lan", "WrongPassword1234567");
    expect((await proxy.login("lan")).status).toBe(200);
    expect(proxy.profiles.get("lan")?.failedSignIns).toBe(0);

    for (let i = 0; i < 4; i += 1) await proxy.login("lan", "WrongPassword1234567");
    expect((await proxy.login("lan")).status).toBe(200);
  });

  test("a disabled tester with the right password gets 403; with a wrong one, 401", async () => {
    const proxy = await proxyWith({ username: "lan", status: "disabled" });

    const disabled = await proxy.login("lan");
    expect(disabled.status).toBe(403);
    expect(body(disabled)).toEqual({ error: "disabled", requestId: lambdaId });
    expect((await proxy.login("lan", "WrongPassword1234567")).status).toBe(401);
  });

  test.each([
    ["no body", undefined],
    ["not an object", "lan"],
    ["no password", { username: "lan" }],
    ["a number as password", { username: "lan", password: 12 }],
    ["an empty username", { username: "", password }],
    ["a password over 200 characters", { username: "lan", password: "x".repeat(201) }],
    ["a username over 64 characters", { username: "l".repeat(65), password }],
  ])("%s answers 400", async (_case, payload) => {
    const proxy = await proxyWith({ username: "lan" });
    const response = await proxy.call("POST", "/auth/login", {}, payload);
    expect(response.status).toBe(400);
    expect(body(response)).toMatchObject({ error: "bad_request", requestId: lambdaId });
  });

  test("each result logs login.success, login.failed with its reason, or login.locked, never the password", async () => {
    const proxy = await proxyWith({ username: "lan" }, { username: "mai", status: "disabled" });
    await proxy.login("lan");
    await proxy.login("nobody");
    await proxy.login("mai");
    for (let i = 0; i < 5; i += 1) await proxy.login("lan", "WrongPassword1234567");
    await proxy.login("lan");

    const events = proxy.logs.lines.filter((l) => String(l["event"]).startsWith("login."));
    expect(events.map((l) => [l["event"], l["level"], l["tester"], l["reason"]])).toEqual([
      ["login.success", "INFO", "lan", undefined],
      ["login.failed", "WARN", "nobody", "wrong_credentials"],
      ["login.failed", "WARN", "mai", "disabled"],
      ...Array.from({ length: 5 }, () => ["login.failed", "WARN", "lan", "wrong_credentials"]),
      ["login.locked", "WARN", "lan", undefined],
      ["login.failed", "WARN", "lan", "locked"],
    ]);
    expect(events.find((l) => l["event"] === "login.locked")?.["lockedUntil"]).toBe("2026-12-21T09:15:00.000Z");
    for (const line of proxy.logs.raw) {
      expect(line).not.toContain(password);
      expect(line).not.toContain("WrongPassword1234567");
    }
  });
});
