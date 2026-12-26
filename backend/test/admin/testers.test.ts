import { describe, expect, test } from "vitest";
import { cognitoVerify } from "../../src/admin/auth";
import { createRoute } from "../../src/admin/routes";
import { fromFunctionUrlEvent, serve } from "../../src/shared/http";
import { checkPassword } from "../../src/shared/passwords";
import { allowedModels, lambdaId, logSink, memoryKeyStore, memoryModelStore, memoryTesterStore, urlEvent } from "../helpers";
import { accessToken, config, jwks } from "./tokens";

const password = "lan-first-2026";
const newPassword = "lan-Second!2026";

function setup() {
  const memory = memoryTesterStore();
  const sink = logSink();
  const route = createRoute({
    models: memoryModelStore().store,
    allowedModels,
    config: async () => config,
    verifier: (c) => cognitoVerify(c, jwks),
    testers: memory.store,
    keys: memoryKeyStore().store,
    defaults: { daily: 300, monthly: 3000 },
    now: () => new Date("2026-12-21T09:00:00Z"),
  });
  const token = accessToken();
  const call = async (method: string, path: string, body?: unknown, auth = true) => {
    const headers: Record<string, string> = auth ? { authorization: `Bearer ${token}` } : {};
    const raw = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
    const response = await serve("admin", route, { write: sink.write })(
      fromFunctionUrlEvent(urlEvent(method, path, headers, raw), lambdaId),
    );
    return { status: response.status, body: response.body === "" ? undefined : JSON.parse(response.body), raw: response.body };
  };
  return { call, memory, logs: sink.lines, raw: sink.raw };
}

describe("admin tester routes", () => {
  test("create stores the hash of the given password and the list shows the tester active", async () => {
    const { call, memory } = setup();
    const created = await call("POST", "/api/testers", { username: "lan", password });

    expect(created.status).toBe(201);
    expect(created.body).toEqual({ username: "lan" });
    expect(await checkPassword(password, memory.profiles.get("lan")!.passwordHash)).toBe(true);

    const list = await call("GET", "/api/testers");
    expect(list.status).toBe(200);
    expect(list.body.testers).toEqual([
      { username: "lan", status: "active", createdAt: expect.any(String), requestsToday: 0, requestsThisMonth: 0 },
    ]);
  });

  test("creating an existing username answers 409 and changes nothing", async () => {
    const { call, memory } = setup();
    await call("POST", "/api/testers", { username: "lan", password });
    const before = { ...memory.profiles.get("lan")! };

    const again = await call("POST", "/api/testers", { username: "lan", password });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: "username_taken" });
    expect(memory.profiles.get("lan")).toEqual(before);
  });

  test.each([
    ["too short", { username: "ab" }],
    ["too long", { username: "a".repeat(33) }],
    ["capitals", { username: "Lan" }],
    ["spaces", { username: "lan tran" }],
    ["not a string", { username: 42 }],
    ["missing", {}],
    ["not JSON", "{username:"],
    ["empty", undefined],
  ])("an invalid username or body (%s) answers 400", async (_name, body) => {
    const { call, memory } = setup();
    const response = await call("POST", "/api/testers", body);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: "bad_request" });
    expect(memory.profiles.size).toBe(0);
  });

  test("changing the password: the new one matches, the old one doesn't, and old tokens end", async () => {
    const { call, memory } = setup();
    await call("POST", "/api/testers", { username: "lan", password });
    const reset = await call("POST", "/api/testers/lan/reset-password", { password: newPassword });

    expect(reset.status).toBe(200);
    expect(reset.body).toEqual({ username: "lan" });
    const hash = memory.profiles.get("lan")!.passwordHash;
    expect(await checkPassword(password, hash)).toBe(false);
    expect(await checkPassword(newPassword, hash)).toBe(true);
    expect(memory.profiles.get("lan")!.tokenVersion).toBe(2);
  });

  test.each([
    ["missing", {}],
    ["not a string", { password: 12345678 }],
    ["too short", { password: "lan2026" }],
    ["too long", { password: "a".repeat(65) }],
    ["with a space", { password: "lan 2026 x" }],
    ["with an accent", { password: "mậtkhẩu2026" }],
  ])("a password that is %s answers 400 and changes nothing", async (_name, body) => {
    const { call, memory } = setup();
    const created = await call("POST", "/api/testers", { username: "minh", ...body });
    expect(created.status).toBe(400);
    expect(created.body).toMatchObject({ error: "bad_request", reason: expect.stringContaining("8 to 64") });
    expect(memory.profiles.size).toBe(0);

    await call("POST", "/api/testers", { username: "lan", password });
    const before = { ...memory.profiles.get("lan")! };
    expect((await call("POST", "/api/testers/lan/reset-password", body)).status).toBe(400);
    expect(memory.profiles.get("lan")).toEqual(before);
  });

  test("disable then enable shows the status each time", async () => {
    const { call } = setup();
    await call("POST", "/api/testers", { username: "lan", password });

    expect((await call("POST", "/api/testers/lan/disable")).body).toEqual({ username: "lan", status: "disabled" });
    expect((await call("GET", "/api/testers")).body.testers[0].status).toBe("disabled");
    expect((await call("POST", "/api/testers/lan/enable")).body).toEqual({ username: "lan", status: "active" });
    expect((await call("GET", "/api/testers")).body.testers[0].status).toBe("active");
  });

  test("delete removes the tester and their usage; a missing tester answers 404", async () => {
    const { call, memory } = setup();
    await call("POST", "/api/testers", { username: "lan", password });
    memory.usage.set("lan|DAY#2026-12-21", 3);

    expect((await call("DELETE", "/api/testers/lan")).status).toBe(200);
    expect(memory.profiles.has("lan")).toBe(false);
    expect(memory.usage.size).toBe(0);
    expect((await call("DELETE", "/api/testers/lan")).status).toBe(404);
  });

  test.each([
    ["POST", "/api/testers/nobody/disable"],
    ["POST", "/api/testers/nobody/enable"],
    ["POST", "/api/testers/nobody/reset-password"],
    ["DELETE", "/api/testers/nobody"],
    ["POST", "/api/testers/NOT%20VALID/disable"],
    ["POST", "/api/testers/lan/explode"],
    ["PUT", "/api/testers"],
    ["GET", "/api/testers/lan/disable"],
  ])("%s %s answers 404", async (method, path) => {
    const { call } = setup();
    expect((await call(method, path, method === "POST" ? { password } : undefined)).status).toBe(404);
  });

  test("no response or log line contains a hash or a password", async () => {
    const { call, memory, raw } = setup();
    const replies = [
      await call("POST", "/api/testers", { username: "lan", password }),
      await call("POST", "/api/testers/lan/reset-password", { password: newPassword }),
      await call("GET", "/api/testers"),
    ];
    const hash = memory.profiles.get("lan")!.passwordHash;

    for (const text of [...replies.map((reply) => reply.raw), ...raw]) {
      for (const secret of [hash, "scrypt$", password, newPassword]) expect(text).not.toContain(secret);
    }
  });

  test("each action writes its audit line with the admin and the tester", async () => {
    const { call, logs } = setup();
    await call("POST", "/api/testers", { username: "lan", password });
    await call("POST", "/api/testers/lan/disable");
    await call("POST", "/api/testers/lan/enable");
    await call("POST", "/api/testers/lan/reset-password", { password: newPassword });
    await call("DELETE", "/api/testers/lan");

    const audit = logs.filter((l) => String(l["event"]).startsWith("admin.") && l["event"] !== "admin.denied");
    expect(audit.map((l) => l["event"])).toEqual([
      "admin.tester_created",
      "admin.tester_disabled",
      "admin.tester_enabled",
      "admin.password_reset",
      "admin.tester_deleted",
    ]);
    for (const line of audit) expect(line).toMatchObject({ level: "INFO", admin: "owner@example.com", target: "lan" });
  });

  test("the tester routes need a signed-in admin", async () => {
    const { call, memory } = setup();
    expect((await call("POST", "/api/testers", { username: "lan", password }, false)).status).toBe(401);
    expect((await call("GET", "/api/testers", undefined, false)).status).toBe(401);
    expect(memory.profiles.size).toBe(0);
  });
});

describe("admin limits and usage", () => {
  test("PUT limits stores them and logs admin.limits_changed", async () => {
    const { call, memory, logs } = setup();
    await call("POST", "/api/testers", { username: "lan", password });
    const response = await call("PUT", "/api/testers/lan/limits", { daily: 100, monthly: 1000 });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ username: "lan", dailyLimit: 100, monthlyLimit: 1000 });
    expect(memory.profiles.get("lan")).toMatchObject({ dailyLimit: 100, monthlyLimit: 1000 });
    expect(logs.find((l) => l["event"] === "admin.limits_changed")).toMatchObject({ level: "INFO", admin: "owner@example.com", target: "lan" });
  });

  test("bad limits answer 400; an unknown tester 404", async () => {
    const { call } = setup();
    await call("POST", "/api/testers", { username: "lan", password });

    const bad = await call("PUT", "/api/testers/lan/limits", { daily: -1, monthly: 10 });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ error: "bad_request", reason: "Limits: whole numbers from 0 to 1,000,000" });
    expect((await call("PUT", "/api/testers/nobody/limits", { daily: 1, monthly: 1 })).status).toBe(404);
    expect((await call("POST", "/api/testers/lan/limits", { daily: 1, monthly: 1 })).status).toBe(404);
  });

  test("the list shows requests today and this month, own limits and the defaults", async () => {
    const { call, memory } = setup();
    await call("POST", "/api/testers", { username: "lan", password });
    await call("PUT", "/api/testers/lan/limits", { daily: 100, monthly: 1000 });
    memory.usage.set("lan|DAY#2026-12-21", 7);
    memory.usage.set("lan|DAY#2026-12-20", 50);
    memory.usage.set("lan|MONTH#2026-12", 57);

    const list = await call("GET", "/api/testers");
    expect(list.body.defaults).toEqual({ daily: 300, monthly: 3000, providers: ["gemini"] });
    expect(list.body.testers[0]).toMatchObject({ username: "lan", dailyLimit: 100, monthlyLimit: 1000, requestsToday: 7, requestsThisMonth: 57 });
  });
});

describe("which AIs a tester can use", () => {
  test("PUT providers stores them in the fixed order and logs admin.providers_changed", async () => {
    const { call, memory, logs } = setup();
    await call("POST", "/api/testers", { username: "lan", password });

    expect(await call("PUT", "/api/testers/lan/providers", { providers: ["openai", "gemini", "openai"] })).toMatchObject({
      status: 200,
      body: { username: "lan", providers: ["gemini", "openai"] },
    });
    expect(memory.profiles.get("lan")!.providers).toEqual(["gemini", "openai"]);
    expect((await call("PUT", "/api/testers/lan/providers", { providers: [] })).body.providers).toEqual([]);

    const changes = logs.filter((line) => line["event"] === "admin.providers_changed");
    expect(changes).toMatchObject([
      { level: "INFO", admin: "owner@example.com", target: "lan", providers: "gemini,openai" },
      { level: "INFO", admin: "owner@example.com", target: "lan", providers: "none" },
    ]);
  });

  test("the list shows each tester's AIs, and the default for the others", async () => {
    const { call } = setup();
    await call("POST", "/api/testers", { username: "lan", password });
    await call("POST", "/api/testers", { username: "minh", password });
    await call("PUT", "/api/testers/lan/providers", { providers: ["claude"] });

    const { body } = await call("GET", "/api/testers");
    expect(body.testers.map((tester: { providers?: string[] }) => tester.providers)).toEqual([["claude"], undefined]);
    expect(body.defaults.providers).toEqual(["gemini"]);
  });

  test.each([
    ["an unknown AI", { providers: ["mistral"] }],
    ["not a list", { providers: "gemini" }],
    ["not names", { providers: [1] }],
    ["missing", {}],
  ])("bad providers (%s) answer 400 and change nothing", async (_case, body) => {
    const { call, memory } = setup();
    await call("POST", "/api/testers", { username: "lan", password });
    const response = await call("PUT", "/api/testers/lan/providers", body);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: "bad_request", reason: expect.stringContaining("gemini, claude, openai") });
    expect(memory.profiles.get("lan")!.providers).toBeUndefined();
  });

  test("an unknown tester or another method answers 404", async () => {
    const { call } = setup();
    expect((await call("PUT", "/api/testers/nobody/providers", { providers: [] })).status).toBe(404);
    expect((await call("GET", "/api/testers/lan/providers")).status).toBe(404);
  });
});
