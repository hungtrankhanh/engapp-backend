import { describe, expect, test } from "vitest";
import { cognitoVerify } from "../../src/admin/auth";
import { createRoute } from "../../src/admin/routes";
import { fromFunctionUrlEvent, serve } from "../../src/shared/http";
import { allowedModels, lambdaId, logSink, memoryKeyStore, memoryModelStore, memoryTesterStore, urlEvent } from "../helpers";
import { accessToken, config, jwks } from "./tokens";

function setup() {
  const memory = memoryModelStore();
  const sink = logSink();
  const route = createRoute({
    config: async () => config,
    verifier: (c) => cognitoVerify(c, jwks),
    testers: memoryTesterStore().store,
    keys: memoryKeyStore().store,
    models: memory.store,
    allowedModels,
  });
  const token = accessToken();
  const call = async (method: string, path: string, body?: unknown, auth = true) => {
    const response = await serve("admin", route, { write: sink.write })(
      fromFunctionUrlEvent(
        urlEvent(method, path, auth ? { authorization: `Bearer ${token}` } : {}, body === undefined ? undefined : JSON.stringify(body)),
        lambdaId,
      ),
    );
    return { status: response.status, body: JSON.parse(response.body) };
  };
  return { call, choices: memory.choices, logs: sink.lines };
}

describe("admin model routes", () => {
  test("GET lists each AI's models and the choice", async () => {
    const { call, choices } = setup();
    choices.claude = "claude-haiku-5-5";
    choices.openai = "gpt-gone"; // chosen before it left the allowlist

    expect(await call("GET", "/api/models")).toEqual({
      status: 200,
      body: {
        models: [
          { provider: "gemini", allowed: allowedModels.gemini, chosen: null },
          { provider: "claude", allowed: allowedModels.claude, chosen: "claude-haiku-5-5" },
          { provider: "openai", allowed: allowedModels.openai, chosen: null },
        ],
      },
    });
  });

  test("PUT saves a choice, or Automatic, and logs admin.model_changed", async () => {
    const { call, choices, logs } = setup();

    expect(await call("PUT", "/api/models/gemini", { model: "gemini-3.8-flash" })).toEqual({
      status: 200,
      body: { provider: "gemini", chosen: "gemini-3.8-flash" },
    });
    expect(choices).toEqual({ gemini: "gemini-3.8-flash" });
    expect(await call("PUT", "/api/models/gemini", { model: null })).toEqual({ status: 200, body: { provider: "gemini", chosen: null } });
    expect(choices).toEqual({});

    const changes = logs.filter((line) => line["event"] === "admin.model_changed");
    expect(changes).toMatchObject([
      { level: "INFO", admin: "owner@example.com", target: "gemini", model: "gemini-3.8-flash" },
      { level: "INFO", admin: "owner@example.com", target: "gemini", model: "automatic" },
    ]);
  });

  test.each([
    ["not on the allowlist", { model: "gemini-pro-latest" }],
    ["another AI's model", { model: "claude-haiku-5-5" }],
    ["empty", { model: "" }],
    ["not a string", { model: 4 }],
    ["missing", {}],
  ])("a model that is %s answers 400 and changes nothing", async (_case, body) => {
    const { call, choices } = setup();
    const response = await call("PUT", "/api/models/gemini", body);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: "bad_request", reason: expect.stringContaining("model") });
    expect(choices).toEqual({});
  });

  test.each([
    ["PUT", "/api/models/mistral"],
    ["GET", "/api/models/gemini"],
    ["POST", "/api/models"],
    ["DELETE", "/api/models/gemini"],
  ])("%s %s answers 404", async (method, path) => {
    const { call, choices } = setup();
    expect((await call(method, path, { model: null })).status).toBe(404);
    expect(choices).toEqual({});
  });

  test("the model routes need a signed-in admin", async () => {
    const { call, choices } = setup();
    expect((await call("GET", "/api/models", undefined, false)).status).toBe(401);
    expect((await call("PUT", "/api/models/gemini", { model: "gemini-3.8-flash" }, false)).status).toBe(401);
    expect(choices).toEqual({});
  });
});
