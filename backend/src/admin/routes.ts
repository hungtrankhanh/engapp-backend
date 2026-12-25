// The admin Lambda's routes: the page, and the API behind a Cognito sign-in.
// The tester routes are in testers.ts, the key routes in keys.ts.
import type { Limits } from "../shared/limits";
import { randomBytes } from "node:crypto";
import { json, type HttpResponse, type Route } from "../shared/http";
import { checkAdmin, cognitoVerify, type AdminConfig, type Verify } from "./auth";
import page from "./page.html";
import type { TesterStore } from "../shared/testers";
import { testerRoutes } from "./testers";
import { keyRoutes, type KeyStore } from "./keys";
import { modelRoutes } from "./models";
import type { AllowedModels, ModelStore } from "../shared/models";

export interface AdminDeps {
  config: () => Promise<AdminConfig>;
  testers: TesterStore;
  keys: KeyStore;
  models: ModelStore;
  allowedModels: AllowedModels;
  verifier?: (config: AdminConfig) => Verify;
  nonce?: () => string;
  defaults?: Limits;
  now?: () => Date;
}

/** One verifier per pool and client, so Cognito's signing keys are fetched once per container. */
function reusedVerifier(): (config: AdminConfig) => Verify {
  let last: { key: string; verify: Verify } | undefined;
  return (config) => {
    const key = `${config.userPoolId}/${config.clientId}`;
    if (last?.key !== key) last = { key, verify: cognitoVerify(config) };
    return last.verify;
  };
}

function renderPage(config: AdminConfig, nonce: string): HttpResponse {
  // `<` is escaped so a value can never close the settings' script tag.
  const settings = JSON.stringify({ clientId: config.clientId, domain: config.domain }).replaceAll("<", "\\u003c");
  return {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": [
        "default-src 'none'",
        `script-src 'nonce-${nonce}'`,
        `style-src 'nonce-${nonce}'`,
        `connect-src 'self' ${config.domain}`,
        "img-src 'self' data:",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join("; "),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    },
    body: page.replaceAll("__NONCE__", nonce).replace("__CONFIG__", settings),
  };
}

export function createRoute({
  config,
  testers,
  keys,
  models,
  allowedModels,
  verifier = reusedVerifier(),
  nonce = () => randomBytes(16).toString("base64"),
  defaults,
  now,
}: AdminDeps): Route {
  const adminRoutes = [
    testerRoutes(testers, { ...(defaults ? { defaults } : {}), ...(now ? { now } : {}) }),
    keyRoutes(keys),
    modelRoutes(models, allowedModels),
  ];
  return async (request, log) => {
    const notFound = () => json(404, { error: "not_found", requestId: request.requestId });

    if (request.path === "/") return request.method === "GET" ? renderPage(await config(), nonce()) : notFound();
    if (request.path !== "/api" && !request.path.startsWith("/api/")) return notFound();

    const admin = await checkAdmin(request, verifier(await config()));
    if ("denied" in admin) {
      log.warn("admin.denied", { reason: admin.denied });
      return json(401, { error: "unauthorized", requestId: request.requestId });
    }
    if (request.method === "GET" && request.path === "/api/me") return json(200, { email: admin.email });
    for (const adminRoute of adminRoutes) {
      const response = await adminRoute(request, log, admin.email);
      if (response !== undefined) return response;
    }
    return notFound();
  };
}
