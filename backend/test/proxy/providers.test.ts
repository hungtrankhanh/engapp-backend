import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Provider } from "../../src/shared/providers";
import { lambdaId } from "../helpers";
import { fakeKeys, proxyWith, readAll, stubProvider } from "./fixtures";

let provider: Awaited<ReturnType<typeof stubProvider>>;
beforeEach(async () => (provider = await stubProvider()));
afterEach(async () => provider.close());

const calls = {
  gemini: ["/ai/gemini/v1beta/models/gemini-3.8-flash:generateContent", { contents: [] }],
  claude: ["/ai/claude/v1/messages", { model: "claude-haiku-5-5", messages: [] }],
  openai: ["/ai/openai/v1/responses", { model: "gpt-6-luna", input: "Hi" }],
} as const;

async function setup(providers: Provider[] | "never set") {
  const proxy = await proxyWith({ username: "lan", providers });
  for (const p of Object.keys(fakeKeys) as Provider[]) proxy.upstreams[p] = provider.url;
  const auth = { authorization: `Bearer ${await proxy.token()}` };
  const ask = async (name: Provider) => {
    const response = await proxy.call("POST", calls[name][0], auth, calls[name][1]);
    return { status: response.status, headers: response.headers, body: JSON.parse(await readAll(response)) };
  };
  return { ...proxy, ask };
}

describe("the AIs a tester can use", () => {
  test("an AI that isn't ticked answers 409, reaches no provider and isn't counted", async () => {
    const proxy = await setup(["claude"]);
    const response = await proxy.ask("gemini");

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "provider_not_allowed", requestId: lambdaId });
    expect(provider.received).toHaveLength(0);
    expect((await proxy.store.list(proxy.clock.now))[0]!.requestsToday).toBe(0);
    expect(proxy.logs.lines.find((l) => l["event"] === "ai.refused")).toMatchObject({
      level: "WARN",
      tester: "lan",
      provider: "gemini",
      reason: "provider_not_allowed",
      status: 409,
    });
  });

  test.each(["claude", "openai"] as const)("a ticked %s answers", async (name) => {
    const proxy = await setup([name]);
    expect((await proxy.ask(name)).status).toBe(200);
    expect(provider.received).toHaveLength(1);
  });

  test("a tester without a choice has Gemini only", async () => {
    const proxy = await setup("never set");
    const statuses = [await proxy.ask("gemini"), await proxy.ask("claude"), await proxy.ask("openai")].map((r) => r.status);
    expect(statuses).toEqual([200, 409, 409]);
  });

  test("changed ticks apply to the next request with the same token", async () => {
    const proxy = await setup(["gemini"]);
    expect((await proxy.ask("claude")).status).toBe(409);
    await proxy.store.setProviders("lan", ["claude"]);
    expect((await proxy.ask("claude")).status).toBe(200);
    expect((await proxy.ask("gemini")).status).toBe(409);
  });

  test("answers and refusals list the ticked AIs with a key, in the fixed order", async () => {
    const proxy = await setup(["openai", "claude", "gemini"]);
    expect((await proxy.ask("gemini")).headers["x-engapp-ai"]).toBe("gemini,claude,openai");
    delete proxy.keys.gemini;
    const noKey = await proxy.ask("gemini");
    expect([noKey.status, noKey.headers["x-engapp-ai"]]).toEqual([503, "claude,openai"]);
    await proxy.store.setProviders("lan", ["claude"]);
    const refused = await proxy.ask("gemini");
    expect([refused.status, refused.headers["x-engapp-ai"]]).toEqual([409, "claude"]);
    proxy.upstreams.claude = "http://127.0.0.1:9";
    const unreachable = await proxy.ask("claude");
    expect([unreachable.status, unreachable.headers["x-engapp-ai"]]).toEqual([502, "claude"]);
  });

  test("no AI ticked gives an empty list", async () => {
    const response = await (await setup([])).ask("gemini");
    expect([response.status, response.headers["x-engapp-ai"]]).toEqual([409, ""]);
  });

  test("without a good token the list isn't given", async () => {
    const proxy = await setup(["gemini"]);
    const response = await proxy.call("POST", calls.gemini[0], {}, calls.gemini[1]);
    expect(response.status).toBe(401);
    expect(response.headers["x-engapp-ai"]).toBeUndefined();
  });

  test("only the tester's own limit carries x-engapp-limit", async () => {
    const proxy = await setup(["gemini"]);
    provider.respond((_req, res) => res.writeHead(429, { "content-type": "application/json", "x-engapp-limit": "daily" }).end("{}"));
    for (let i = 0; i < 3; i += 1) expect((await proxy.ask("gemini")).headers["x-engapp-limit"]).toBeUndefined();

    const limited = await proxy.ask("gemini"); // the fixture allows 3 a day
    expect(limited.status).toBe(429);
    expect(limited.headers["x-engapp-limit"]).toBe("daily");
    expect(limited.headers["x-engapp-ai"]).toBe("gemini");
  });
});
