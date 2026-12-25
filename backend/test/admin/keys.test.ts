import { describe, expect, test } from "vitest";
import { cognitoVerify } from "../../src/admin/auth";
import type { KeyStore } from "../../src/admin/keys";
import { createRoute } from "../../src/admin/routes";
import { fromFunctionUrlEvent, serve } from "../../src/shared/http";
import { allowedModels, lambdaId, logSink, memoryKeyStore, memoryModelStore, memoryTesterStore, urlEvent } from "../helpers";
import { accessToken, config, jwks } from "./tokens";

const geminiKey = "AQ-test-not-a-real-key-0123456789abcdef";

function setup(keys: KeyStore = memoryKeyStore().store) {
  const memory = memoryKeyStore();
  const store = keys ?? memory.store;
  const sink = logSink();
  const route = createRoute({
    models: memoryModelStore().store,
    allowedModels,
    config: async () => config,
    verifier: (c) => cognitoVerify(c, jwks),
    testers: memoryTesterStore().store,
    keys: store,
  });
  const token = accessToken();
  const call = async (method: string, path: string, body?: unknown, auth = true) => {
    const headers: Record<string, string> = auth ? { authorization: `Bearer ${token}` } : {};
    const raw = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
    const response = await serve("admin", route, { write: sink.write })(
      fromFunctionUrlEvent(urlEvent(method, path, headers, raw), lambdaId),
    );
    return { status: response.status, body: JSON.parse(response.body), raw: response.body };
  };
  return { call, logs: sink.lines, raw: sink.raw };
}

describe("admin key routes", () => {
  test("GET /api/keys lists every provider, set or not", async () => {
    const { call } = setup();
    expect((await call("GET", "/api/keys")).body).toEqual({
      keys: [
        { provider: "gemini", set: false },
        { provider: "claude", set: false },
        { provider: "openai", set: false },
      ],
    });
  });

  test("saving a Gemini key stores it and the list shows it set with the time", async () => {
    const memory = memoryKeyStore();
    const { call } = setup(memory.store);

    const saved = await call("PUT", "/api/keys/gemini", { key: `  ${geminiKey}\n` });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ provider: "gemini", set: true });
    expect(memory.saved.get("gemini")?.key).toBe(geminiKey);
    expect((await call("GET", "/api/keys")).body.keys[0]).toEqual({
      provider: "gemini",
      set: true,
      updatedAt: "2026-12-21T09:00:00.000Z",
    });
  });

  test("the key never appears in a response or a log line", async () => {
    const { call, raw } = setup();
    const saved = await call("PUT", "/api/keys/gemini", { key: geminiKey });
    const list = await call("GET", "/api/keys");
    expect(saved.raw).not.toContain(geminiKey);
    expect(list.raw).not.toContain(geminiKey);
    for (const line of raw) expect(line).not.toContain(geminiKey);
  });

  test.each([
    ["empty", { key: "" }],
    ["only spaces", { key: "    " }],
    ["short", { key: "abc123" }],
    ["too long", { key: "k".repeat(513) }],
    ["inner space", { key: "AQ-test-not a-real-key-0123456789" }],
    ["inner newline", { key: "AQ-test-not\na-real-key-0123456789" }],
    ["not a string", { key: 12345678901234567890 }],
    ["missing", {}],
    ["not JSON", "{key:"],
  ])("a bad key (%s) answers 400 with a clear reason", async (_name, body) => {
    const memory = memoryKeyStore();
    const { call } = setup(memory.store);
    const response = await call("PUT", "/api/keys/gemini", body);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: "bad_request", reason: expect.stringContaining("key") });
    expect(memory.saved.size).toBe(0);
  });

  test.each([
    ["PUT", "/api/keys/mistral"],
    ["PUT", "/api/keys/Gemini"],
    ["PUT", "/api/keys/gemini/extra"],
    ["GET", "/api/keys/gemini"],
    ["POST", "/api/keys"],
    ["DELETE", "/api/keys/gemini"],
  ])("%s %s answers 404 and stores nothing", async (method, path) => {
    const memory = memoryKeyStore();
    const { call } = setup(memory.store);
    expect((await call(method, path, { key: geminiKey })).status).toBe(404);
    expect(memory.saved.size).toBe(0);
  });

  test("saving writes an admin.key_saved line with the admin and the provider", async () => {
    const { call, logs } = setup();
    await call("PUT", "/api/keys/claude", { key: "sk-test-not-a-real-key-0123456789abcdef" });
    expect(logs).toContainEqual(
      expect.objectContaining({ event: "admin.key_saved", level: "INFO", admin: "owner@example.com", target: "claude" }),
    );
  });

  test("the key routes need a signed-in admin", async () => {
    const memory = memoryKeyStore();
    const { call } = setup(memory.store);
    expect((await call("PUT", "/api/keys/gemini", { key: geminiKey }, false)).status).toBe(401);
    expect((await call("GET", "/api/keys", undefined, false)).status).toBe(401);
    expect(memory.saved.size).toBe(0);
  });

  test("a Parameter Store failure answers 500 and the key stays out of the log", async () => {
    const failing: KeyStore = {
      save: async () => {
        throw new Error("AccessDeniedException");
      },
      status: async () => [],
    };
    const { call, raw } = setup(failing);
    expect((await call("PUT", "/api/keys/gemini", { key: geminiKey })).status).toBe(500);
    for (const line of raw) expect(line).not.toContain(geminiKey);
  });
});
