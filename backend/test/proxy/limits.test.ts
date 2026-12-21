import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { lambdaId } from "../helpers";
import { proxyWith, readAll, stubProvider } from "./fixtures";

let provider: Awaited<ReturnType<typeof stubProvider>>;
beforeEach(async () => (provider = await stubProvider()));
afterEach(async () => provider.close());

const path = "/ai/gemini/v1beta/models/gemini-3.8-flash:generateContent";
const chat = { contents: [] };

async function setup(limits?: { daily: number; monthly: number }) {
  const proxy = await proxyWith({ username: "lan" });
  proxy.upstreams.gemini = provider.url;
  if (limits) await proxy.store.setLimits("lan", limits);
  const auth = { authorization: `Bearer ${await proxy.token()}` };
  const ask = async () => {
    const response = await proxy.call("POST", path, auth, chat);
    await readAll(response);
    return response;
  };
  return { ...proxy, auth, ask };
}

describe("per-tester limits", () => {
  test("at the daily limit, one more request gets 429 daily and nothing reaches the provider", async () => {
    const proxy = await setup({ daily: 2, monthly: 100 });
    expect((await proxy.ask()).status).toBe(200);
    expect((await proxy.ask()).status).toBe(200);

    const refused = await proxy.ask();
    expect(refused.status).toBe(429);
    expect(JSON.parse(refused.body)).toEqual({ error: "limit_reached", reason: "daily", requestId: lambdaId });
    expect(provider.received).toHaveLength(2);
  });

  test("at the monthly limit, 429 monthly", async () => {
    const proxy = await setup({ daily: 100, monthly: 1 });
    await proxy.ask();
    const refused = await proxy.ask();
    expect(refused.status).toBe(429);
    expect(JSON.parse(refused.body)).toMatchObject({ reason: "monthly" });
  });

  test("a new UTC day starts the daily count again", async () => {
    const proxy = await setup({ daily: 1, monthly: 100 });
    proxy.clock.now = new Date("2026-12-21T23:59:59Z");
    expect((await proxy.ask()).status).toBe(200);
    expect((await proxy.ask()).status).toBe(429);
    proxy.clock.now = new Date("2026-12-22T00:00:00Z");
    expect((await proxy.ask()).status).toBe(200);
  });

  test("two requests at once at the last allowed slot: only one is forwarded", async () => {
    const proxy = await setup({ daily: 1, monthly: 100 });
    const statuses = (await Promise.all([proxy.ask(), proxy.ask()])).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 429]);
    expect(provider.received).toHaveLength(1);
  });

  test("changed limits apply to the next request", async () => {
    const proxy = await setup({ daily: 1, monthly: 100 });
    await proxy.ask();
    expect((await proxy.ask()).status).toBe(429);
    await proxy.store.setLimits("lan", { daily: 5, monthly: 100 });
    expect((await proxy.ask()).status).toBe(200);
  });

  test("the defaults apply when the tester has no limits of their own", async () => {
    const proxy = await setup();
    for (let i = 0; i < 3; i += 1) expect((await proxy.ask()).status).toBe(200);
    expect((await proxy.ask()).status).toBe(429); // the fixture's defaults: 3 a day
  });

  test("refused calls (no token, model not allowed, no key) are not counted", async () => {
    const proxy = await setup({ daily: 1, monthly: 100 });
    await proxy.call("POST", path, {}, chat);
    await proxy.call("POST", "/ai/gemini/v1beta/models/gemini-pro-latest:generateContent", proxy.auth, chat);
    delete proxy.keys.gemini;
    await proxy.call("POST", path, proxy.auth, chat);
    proxy.keys.gemini = "not-a-real-gemini-key-0001";

    expect((await proxy.ask()).status).toBe(200);
  });

  test("a reached limit logs ai.refused with daily_limit or monthly_limit", async () => {
    const proxy = await setup({ daily: 1, monthly: 1 });
    await proxy.ask();
    await proxy.ask();
    await proxy.store.setLimits("lan", { daily: 5, monthly: 1 });
    await proxy.ask();

    const refused = proxy.logs.lines.filter((l) => l["event"] === "ai.refused");
    expect(refused.map((l) => [l["reason"], l["status"], l["tester"]])).toEqual([
      ["daily_limit", 429, "lan"],
      ["monthly_limit", 429, "lan"],
    ]);
  });

  test("a counted request sets lastUsedAt", async () => {
    const proxy = await setup();
    await proxy.ask();
    expect(proxy.profiles.get("lan")?.lastUsedAt).toBe("2026-12-21T09:00:00.000Z");
  });
});
