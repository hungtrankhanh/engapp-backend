import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Provider } from "../../src/shared/providers";
import { fakeKeys, proxyWith, readAll, stubProvider } from "./fixtures";

let provider: Awaited<ReturnType<typeof stubProvider>>;
beforeEach(async () => (provider = await stubProvider()));
afterEach(async () => provider.close());

async function setup() {
  const proxy = await proxyWith({ username: "lan" });
  for (const p of Object.keys(fakeKeys) as Provider[]) proxy.upstreams[p] = provider.url;
  const auth = { authorization: `Bearer ${await proxy.token()}` };
  const send = async (path: string, body: unknown, headers = {}) =>
    readAll(await proxy.call("POST", path, { ...auth, ...headers }, body));
  return { ...proxy, send };
}

const gemini = "/ai/gemini/v1beta/models/gemini-3.8-flash";
const chat = { contents: [{ role: "user", parts: [{ text: "Hi" }] }] };
const plain = {
  claude: { path: "/ai/claude/v1/messages", body: { model: "claude-sonnet-5-5", max_tokens: 10, messages: [{ role: "user", content: "Hi" }], stream: true } },
  openai: { path: "/ai/openai/v1/responses", body: { model: "gpt-6-luna", input: "Hi", store: false } },
};

describe("the owner's model choice", () => {
  test.each([":streamGenerateContent?alt=sse", ":generateContent"])("the chosen Gemini model replaces the one in the path (%s)", async (method) => {
    const proxy = await setup();
    proxy.choices.gemini = "gemini-3.5-flash-lite";
    await proxy.send(gemini + method, chat);

    expect(provider.received[0]!.url).toBe(`/v1beta/models/gemini-3.5-flash-lite${method}`);
    expect(JSON.parse(provider.received[0]!.body)).toEqual(chat);
  });

  test.each([
    ["claude", "claude-haiku-5-5"],
    ["openai", "gpt-6.1-terra"],
  ] as const)("the chosen %s model replaces the one in the body, and the rest stays", async (name, model) => {
    const proxy = await setup();
    proxy.choices[name] = model;
    await proxy.send(plain[name].path, plain[name].body);

    expect(JSON.parse(provider.received[0]!.body)).toEqual({ ...plain[name].body, model });
  });

  test("a replaced Claude model drops fallbacks and the beta header; the same model keeps them", async () => {
    const proxy = await setup();
    const body = { ...plain.claude.body, fallbacks: "default" };
    const beta = { "anthropic-beta": "server-side-fallback-2026-07-01" };
    proxy.choices.claude = "claude-haiku-5-5";
    await proxy.send(plain.claude.path, body, beta);
    proxy.choices.claude = "claude-sonnet-5-5";
    await proxy.send(plain.claude.path, body, beta);

    expect(JSON.parse(provider.received[0]!.body)).toEqual({ ...plain.claude.body, model: "claude-haiku-5-5" });
    expect(provider.received[0]!.headers["anthropic-beta"]).toBeUndefined();
    expect(provider.received[1]!.body).toBe(JSON.stringify(body));
    expect(provider.received[1]!.headers["anthropic-beta"]).toBe("server-side-fallback-2026-07-01");
  });

  test("a choice for one AI leaves the others alone", async () => {
    const proxy = await setup();
    proxy.choices.gemini = "gemini-3.5-flash-lite";
    await proxy.send(plain.openai.path, plain.openai.body);

    expect(provider.received[0]!.body).toBe(JSON.stringify(plain.openai.body));
  });

  test("Automatic again uses the app's model from the next request", async () => {
    const proxy = await setup();
    proxy.choices.gemini = "gemini-3.5-flash-lite";
    await proxy.send(`${gemini}:generateContent`, chat);
    delete proxy.choices.gemini;
    await proxy.send(`${gemini}:generateContent`, chat);

    expect(provider.received.map((r) => r.url)).toEqual([
      "/v1beta/models/gemini-3.5-flash-lite:generateContent",
      "/v1beta/models/gemini-3.8-flash:generateContent",
    ]);
  });

  test("a chosen model no longer allowed counts as Automatic", async () => {
    const proxy = await setup();
    proxy.choices.gemini = "gemini-gone";
    await proxy.send(`${gemini}:generateContent`, chat);

    expect(provider.received[0]!.url).toBe("/v1beta/models/gemini-3.8-flash:generateContent");
  });

  test("ai.request and ai.response log the model that answers", async () => {
    const proxy = await setup();
    proxy.choices.gemini = "gemini-3.5-flash-lite";
    await proxy.send(`${gemini}:generateContent`, chat);

    const lines = proxy.logs.lines.filter((l) => l["event"] === "ai.request" || l["event"] === "ai.response");
    expect(lines.map((l) => l["model"])).toEqual(["gemini-3.5-flash-lite", "gemini-3.5-flash-lite"]);
  });
});
