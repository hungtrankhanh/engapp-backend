import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Provider } from "../../src/shared/providers";
import { lambdaId } from "../helpers";
import { fakeKeys, proxyWith, readAll, stubProvider } from "./fixtures";

let provider: Awaited<ReturnType<typeof stubProvider>>;
beforeEach(async () => (provider = await stubProvider()));
afterEach(async () => provider.close());

async function setup(...testers: { username: string; status?: "active" | "disabled" }[]) {
  const proxy = await proxyWith(...(testers.length > 0 ? testers : [{ username: "lan" }]));
  for (const p of ["gemini", "claude", "openai"] as Provider[]) proxy.upstreams[p] = provider.url;
  const token = await proxy.token(testers[0]?.username ?? "lan");
  return { ...proxy, auth: { authorization: `Bearer ${token}` }, bearer: token };
}

const geminiStream = "/ai/gemini/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse";
const geminiOnce = "/ai/gemini/v1beta/models/gemini-3.8-flash:generateContent";
const chat = { contents: [{ role: "user", parts: [{ text: "Hello Mia, a private sentence" }] }] };

describe("AI forwarding", () => {
  test("a Gemini streaming reply arrives in pieces as Gemini sends it", async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let secondSent = false;
    provider.respond((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: one\n\n");
      void released.then(() => {
        secondSent = true;
        res.end("data: two\n\n");
      });
    });
    const proxy = await setup();

    const response = await proxy.call("POST", geminiStream, proxy.auth, chat);
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("text/event-stream");

    const pieces = response.stream![Symbol.asyncIterator]();
    const first = await pieces.next();
    expect(Buffer.from(first.value as Uint8Array).toString()).toBe("data: one\n\n");
    expect(secondSent).toBe(false);
    release();
    let rest = "";
    for (let next = await pieces.next(); !next.done; next = await pieces.next()) rest += Buffer.from(next.value).toString();
    expect(rest).toBe("data: two\n\n");
    expect(provider.received[0]!.url).toBe("/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse");
  });

  test.each([
    ["gemini", geminiOnce, chat, "/v1beta/models/gemini-3.8-flash:generateContent", { "x-goog-api-key": fakeKeys.gemini }],
    [
      "claude",
      "/ai/claude/v1/messages",
      { model: "claude-haiku-5-5", max_tokens: 10, messages: [{ role: "user", content: "Hi" }] },
      "/v1/messages",
      { "x-api-key": fakeKeys.claude, "anthropic-version": "2026-10-21" },
    ],
    ["openai", "/ai/openai/v1/responses", { model: "gpt-6-luna", input: "Hi" }, "/v1/responses", { authorization: `Bearer ${fakeKeys.openai}` }],
  ] as const)(
    "%s gets the body unchanged with its own key header and never the tester's token",
    async (_name, path, payload, upstreamPath, expectedHeaders) => {
      const proxy = await setup();
      const body = JSON.stringify(payload);
      await readAll(await proxy.call("POST", path, { ...proxy.auth, "content-type": "application/json" }, body));

      const got = provider.received[0]!;
      expect(got.method).toBe("POST");
      expect(got.url).toBe(upstreamPath);
      expect(got.body).toBe(body);
      expect(got.headers).toMatchObject(expectedHeaders);
      expect(got.headers["content-type"]).toBe("application/json");
      expect(JSON.stringify(got.headers)).not.toContain(proxy.bearer);
    },
  );

  test("the app's anthropic-version is passed on, and Gemini's key= query parameter is dropped", async () => {
    const proxy = await setup();
    const claude = { model: "claude-haiku-5-5", max_tokens: 10, messages: [] };
    await readAll(await proxy.call("POST", "/ai/claude/v1/messages", { ...proxy.auth, "anthropic-version": "2027-01-01" }, claude));
    await readAll(await proxy.call("POST", `${geminiStream}&key=someone-elses-key`, proxy.auth, chat));

    expect(provider.received[0]!.headers["anthropic-version"]).toBe("2027-01-01");
    expect(provider.received[1]!.url).toBe("/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse");
  });

  test("a non-streaming call returns the provider's JSON and status", async () => {
    provider.respond((_req, res) => res.writeHead(201, { "content-type": "application/json" }).end('{"candidates":[]}'));
    const proxy = await setup();
    const response = await proxy.call("POST", geminiOnce, proxy.auth, chat);

    expect(response.status).toBe(201);
    expect(response.headers["content-type"]).toBe("application/json");
    expect(await readAll(response)).toBe('{"candidates":[]}');
    expect(response.headers["x-request-id"]).toBe(lambdaId);
  });

  test.each([429, 500])("a provider %i reaches the app with the same status and body", async (status) => {
    provider.respond((_req, res) =>
      res.writeHead(status, { "content-type": "application/json", "retry-after": "7" }).end('{"error":{"code":"x"}}'),
    );
    const proxy = await setup();
    const response = await proxy.call("POST", geminiOnce, proxy.auth, chat);

    expect(response.status).toBe(status);
    expect(await readAll(response)).toBe('{"error":{"code":"x"}}');
    expect(response.headers["retry-after"]).toBe("7");
  });
});

describe("AI refusals send nothing to a provider", () => {
  test.each([
    ["a Gemini model not on the allowlist", "/ai/gemini/v1beta/models/gemini-pro-latest:generateContent", chat, "model_not_allowed"],
    ["a Claude model not on the allowlist", "/ai/claude/v1/messages", { model: "claude-opus-5-5", messages: [] }, "model_not_allowed"],
    ["an unknown Gemini method", "/ai/gemini/v1beta/models/gemini-3.8-flash:countTokens", chat, undefined],
    ["an unknown path", "/ai/claude/v1/models", {}, undefined],
    ["an unknown provider", "/ai/mistral/v1/chat", {}, undefined],
  ])("%s answers 404", async (_case, path, payload, reason) => {
    const proxy = await setup();
    const response = await proxy.call("POST", path, proxy.auth, payload);

    expect(response.status).toBe(404);
    expect(JSON.parse(response.body)).toEqual({ error: "not_found", ...(reason ? { reason } : {}), requestId: lambdaId });
    expect(provider.received).toHaveLength(0);
  });

  test("no token or a bad token answers 401, a disabled tester 403", async () => {
    const proxy = await setup({ username: "lan" }, { username: "mai" });
    const noToken = await proxy.call("POST", geminiOnce, {}, chat);
    const badToken = await proxy.call("POST", geminiOnce, { authorization: "Bearer abc.def" }, chat);
    const maiToken = await proxy.token("mai");
    await proxy.store.setStatus("mai", "disabled");
    const disabled = await proxy.call("POST", geminiOnce, { authorization: `Bearer ${maiToken}` }, chat);

    expect([noToken.status, badToken.status, disabled.status]).toEqual([401, 401, 403]);
    expect(JSON.parse(noToken.body)).toEqual({ error: "unauthorized", reason: "no_token", requestId: lambdaId });
    expect(JSON.parse(badToken.body)).toEqual({ error: "unauthorized", reason: "bad_token", requestId: lambdaId });
    expect(JSON.parse(disabled.body)).toEqual({ error: "disabled", requestId: lambdaId });
    expect(provider.received).toHaveLength(0);
  });

  test("no key saved for the provider answers 503", async () => {
    const proxy = await setup();
    delete proxy.keys.claude;
    const response = await proxy.call("POST", "/ai/claude/v1/messages", proxy.auth, { model: "claude-haiku-5-5", messages: [] });

    expect(response.status).toBe(503);
    expect(JSON.parse(response.body)).toEqual({ error: "no_key", requestId: lambdaId });
    expect(provider.received).toHaveLength(0);
  });

  test("a body over 6 MB answers 413; a Claude body without a model answers 400", async () => {
    const proxy = await setup();
    const huge = await proxy.call("POST", geminiOnce, proxy.auth, `{"x":"${"x".repeat(6 * 1024 * 1024)}"}`);
    const noModel = await proxy.call("POST", "/ai/claude/v1/messages", proxy.auth, "not json");

    expect(huge.status).toBe(413);
    expect(JSON.parse(huge.body)).toMatchObject({ error: "too_large" });
    expect(noModel.status).toBe(400);
    expect(JSON.parse(noModel.body)).toMatchObject({ error: "bad_request" });
    expect(provider.received).toHaveLength(0);
  });

  test("an unreachable provider answers 502", async () => {
    const proxy = await setup();
    proxy.upstreams.gemini = "http://127.0.0.1:9";
    const response = await proxy.call("POST", geminiOnce, proxy.auth, chat);

    expect(response.status).toBe(502);
    expect(JSON.parse(response.body)).toEqual({ error: "upstream_unreachable", requestId: lambdaId });
  });
});

test("a provider that doesn't answer in time gets 502, logged with reason timeout", async () => {
  provider.respond(() => undefined); // never answers; the fixture's timeout is 2 seconds
  const proxy = await setup();
  const response = await proxy.call("POST", geminiOnce, proxy.auth, chat);

  expect(response.status).toBe(502);
  expect(proxy.logs.lines.find((l) => l["event"] === "ai.response")).toMatchObject({ level: "ERROR", status: 502, reason: "timeout" });
});

describe("AI logs", () => {
  test("ai.request and ai.response share the request ID and record provider, model, status, upstream status and request ID, durationMs and firstByteMs", async () => {
    provider.respond((_req, res) => res.writeHead(200, { "content-type": "application/json", "request-id": "req_0123" }).end("{}"));
    const proxy = await setup();
    await readAll(await proxy.call("POST", "/ai/claude/v1/messages", proxy.auth, { model: "claude-haiku-5-5", messages: [] }));

    const request = proxy.logs.lines.find((l) => l["event"] === "ai.request")!;
    const response = proxy.logs.lines.find((l) => l["event"] === "ai.response")!;
    expect(request).toMatchObject({ level: "INFO", requestId: lambdaId, tester: "lan", provider: "claude", model: "claude-haiku-5-5", stream: false });
    expect(response).toMatchObject({
      level: "INFO",
      requestId: lambdaId,
      tester: "lan",
      provider: "claude",
      model: "claude-haiku-5-5",
      status: 200,
      upstreamStatus: 200,
      upstreamRequestId: "req_0123",
    });
    expect(response["durationMs"]).toEqual(expect.any(Number));
    expect(response["firstByteMs"]).toEqual(expect.any(Number));
  });

  test("a Gemini stream request is logged as streamed", async () => {
    const proxy = await setup();
    await readAll(await proxy.call("POST", geminiStream, proxy.auth, chat));
    expect(proxy.logs.lines.find((l) => l["event"] === "ai.request")).toMatchObject({ stream: true, model: "gemini-3.8-flash" });
  });

  test("a refusal logs ai.refused with its reason", async () => {
    const proxy = await setup();
    delete proxy.keys.gemini;
    await proxy.call("POST", geminiOnce, {}, chat);
    await proxy.call("POST", "/ai/gemini/v1beta/models/gemini-pro-latest:generateContent", proxy.auth, chat);
    await proxy.call("POST", geminiOnce, proxy.auth, chat);

    const refused = proxy.logs.lines.filter((l) => l["event"] === "ai.refused");
    expect(refused.map((l) => [l["level"], l["reason"], l["status"]])).toEqual([
      ["WARN", "no_token", 401],
      ["WARN", "model_not_allowed", 404],
      ["WARN", "no_key", 503],
    ]);
  });

  test("a stream the app stops reading logs ai.stream_aborted with client_closed", async () => {
    provider.respond((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: one\n\n"); // and never ends
    });
    const proxy = await setup();
    const response = await proxy.call("POST", geminiStream, proxy.auth, chat);
    const pieces = response.stream![Symbol.asyncIterator]();
    await pieces.next();
    await pieces.return!();

    expect(proxy.logs.lines.find((l) => l["event"] === "ai.stream_aborted")).toMatchObject({
      level: "WARN",
      reason: "client_closed",
      bytes: 11,
      provider: "gemini",
    });
  });

  test("a stream the provider breaks logs ai.stream_aborted with upstream_closed", async () => {
    provider.respond((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: one\n\n");
      setTimeout(() => res.socket?.destroy(), 20);
    });
    const proxy = await setup();
    const text = await readAll(await proxy.call("POST", geminiStream, proxy.auth, chat));

    expect(text).toBe("data: one\n\n");
    expect(proxy.logs.lines.find((l) => l["event"] === "ai.stream_aborted")).toMatchObject({ reason: "upstream_closed" });
  });

  test("no body, key or token appears in any log line", async () => {
    provider.respond((_req, res) => res.writeHead(200, { "content-type": "application/json" }).end('{"reply":"a private answer"}'));
    const proxy = await setup();
    await readAll(await proxy.call("POST", geminiOnce, proxy.auth, chat));
    delete proxy.keys.claude;
    await proxy.call("POST", "/ai/claude/v1/messages", proxy.auth, { model: "claude-haiku-5-5", messages: [{ content: "secret words" }] });

    for (const line of proxy.logs.raw) {
      for (const secret of [proxy.bearer, ...Object.values(fakeKeys), "private sentence", "private answer", "secret words"]) {
        expect(line).not.toContain(secret);
      }
    }
  });
});
