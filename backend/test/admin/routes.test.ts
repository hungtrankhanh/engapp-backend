import { describe, expect, test } from "vitest";
import { cognitoVerify, type AdminConfig } from "../../src/admin/auth";
import { createRoute, type AdminDeps } from "../../src/admin/routes";
import { fromFunctionUrlEvent, serve } from "../../src/shared/http";
import { allowedModels, lambdaId, logSink, memoryKeyStore, memoryModelStore, memoryTesterStore, urlEvent } from "../helpers";
import { accessToken, config, jwks } from "./tokens";

const verifier = (c: AdminConfig) => cognitoVerify(c, jwks);

function call(method: string, path: string, headers: Record<string, string> = {}, deps: Partial<AdminDeps> = {}) {
  const sink = logSink();
  const route = createRoute({
    models: memoryModelStore().store,
    allowedModels, config: async () => config, verifier, testers: memoryTesterStore().store, keys: memoryKeyStore().store, nonce: () => "test-nonce", ...deps });
  const response = serve("admin", route, { write: sink.write })(
    fromFunctionUrlEvent(urlEvent(method, path, headers), lambdaId),
  );
  return response.then((r) => ({ ...r, logs: sink.lines }));
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

describe("admin page", () => {
  test("GET / serves the admin page with Sign in, its settings and security headers", async () => {
    const response = await call("GET", "/");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(response.body).toContain("Sign in");
    expect(response.body).toContain(config.clientId);
    expect(response.body).toContain(config.domain);
    expect(response.body).not.toContain("__CONFIG__");
    expect(response.body).not.toContain("__NONCE__");
    expect(response.body).toContain('nonce="test-nonce"');

    const csp = response.headers["content-security-policy"] ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'nonce-test-nonce'");
    expect(csp).toContain(`connect-src 'self' ${config.domain}`);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(response.headers).toMatchObject({
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    });
  });

  test("the page settings can't break out of their script tag", async () => {
    const evil = { ...config, domain: "https://x.example</script><script>alert(1)</script>" };
    const response = await call("GET", "/", {}, { config: async () => evil });
    expect(response.body).not.toContain("</script><script>alert(1)");
  });

  test("a new nonce is made for every page by default", async () => {
    const deps = { nonce: undefined } as unknown as Partial<AdminDeps>;
    const route = createRoute({
    models: memoryModelStore().store,
    allowedModels, config: async () => config, verifier, testers: memoryTesterStore().store, keys: memoryKeyStore().store, ...deps });
    const sink = logSink();
    const get = () => serve("admin", route, { write: sink.write })(fromFunctionUrlEvent(urlEvent("GET", "/"), lambdaId));
    const [a, b] = await Promise.all([get(), get()]);
    expect(a.headers["content-security-policy"]).not.toBe(b.headers["content-security-policy"]);
  });

  test("POST / answers 404", async () => {
    expect((await call("POST", "/")).status).toBe(404);
  });
});

describe("admin API sign-in check", () => {
  test("GET /api/me with a valid access token answers the signed-in email", async () => {
    const response = await call("GET", "/api/me", bearer(accessToken()));
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ email: "owner@example.com" });
  });

  test.each([
    ["no header", {}],
    ["no Bearer prefix", { authorization: accessToken() }],
    ["empty Bearer", { authorization: "Bearer " }],
  ])("/api without a token (%s) answers 401 and logs admin.denied no_token", async (_name, headers) => {
    const response = await call("GET", "/api/me", headers);
    expect(response.status).toBe(401);
    expect(JSON.parse(response.body)).toEqual({ error: "unauthorized", requestId: lambdaId });
    expect(response.logs).toContainEqual(expect.objectContaining({ event: "admin.denied", reason: "no_token", level: "WARN" }));
  });

  test("an expired token answers 401 and logs admin.denied expired", async () => {
    const past = Math.floor(Date.now() / 1000) - 7200;
    const response = await call("GET", "/api/me", bearer(accessToken({ iat: past, auth_time: past, exp: past + 3600 })));
    expect(response.status).toBe(401);
    expect(response.logs).toContainEqual(expect.objectContaining({ event: "admin.denied", reason: "expired" }));
  });

  test.each([
    ["another pool", accessToken({ iss: "https://cognito-idp.ap-southeast-1.amazonaws.com/ap-southeast-1_Other" })],
    ["another client", accessToken({ client_id: "someotherclient00000000000" })],
    ["an ID token", accessToken({ token_use: "id" })],
    ["a bad signature", accessToken({}, { wrongKey: true })],
    ["garbage", "not.a.jwt"],
  ])("a token from %s answers 401 bad_token", async (_name, token) => {
    const response = await call("GET", "/api/me", bearer(token));
    expect(response.status).toBe(401);
    expect(response.logs).toContainEqual(expect.objectContaining({ event: "admin.denied", reason: "bad_token" }));
    expect(response.body).not.toContain(token);
  });

  test("an unknown /api path answers 401 without a token and 404 with one", async () => {
    expect((await call("GET", "/api/nope")).status).toBe(401);
    expect((await call("GET", "/api/nope", bearer(accessToken()))).status).toBe(404);
  });

  test("a page or token check that can't load its settings answers 500, not 401", async () => {
    const config = async (): Promise<AdminConfig> => {
      throw new Error("ParameterNotFound");
    };
    expect((await call("GET", "/", {}, { config })).status).toBe(500);
    expect((await call("GET", "/api/me", bearer(accessToken()), { config })).status).toBe(500);
  });

  test("the token is never written to the logs", async () => {
    const token = accessToken();
    const response = await call("GET", "/api/me", bearer(token));
    expect(JSON.stringify(response.logs)).not.toContain(token);
  });
});
