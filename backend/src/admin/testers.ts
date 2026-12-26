// The admin's tester routes: list, create, disable, enable, change password, delete. The owner chooses
// each password; only its scrypt hash is stored, and no reply holds it.
import { json, jsonBody, type HttpRequest, type HttpResponse } from "../shared/http";
import type { Logger } from "../shared/log";
import { hashPassword, validPassword } from "../shared/passwords";
import { maxLimit, parseLimits, type Limits } from "../shared/limits";
import { defaultProviders, parseProviders, providers } from "../shared/providers";
import { validUsername, type TesterStore } from "../shared/testers";

export interface TesterRouteOptions {
  hash?: (password: string) => Promise<string>;
  now?: () => Date;
  defaults?: Limits;
}

export type AdminRoute = (request: HttpRequest, log: Logger, admin: string) => Promise<HttpResponse | undefined>;

const testerPath = /^\/api\/testers\/([^/]+)(?:\/(disable|enable|reset-password|limits|providers))?$/;

export function testerRoutes(
  store: TesterStore,
  {
    hash = hashPassword,
    now = () => new Date(),
    defaults = { daily: 300, monthly: 3000 },
  }: TesterRouteOptions = {},
): AdminRoute {
  return async (request, log, admin) => {
    const { method, path, requestId } = request;
    const notFound = () => json(404, { error: "not_found", requestId });
    /** The body's password, or undefined when it breaks the rule. */
    const givenPassword = () => {
      const value = (jsonBody(request) as { password?: unknown } | undefined)?.password;
      return typeof value === "string" && validPassword.test(value) ? value : undefined;
    };
    const badPassword = () =>
      json(400, { error: "bad_request", reason: "Password: 8 to 64 letters, digits or symbols, no spaces or accents", requestId });
    const audit = (event: string, target: string) => log.info(event, { admin, target });

    if (path === "/api/testers") {
      if (method === "GET") return json(200, { testers: await store.list(now()), defaults: { ...defaults, providers: defaultProviders } });
      if (method !== "POST") return notFound();

      const username = (jsonBody(request) as { username?: unknown } | undefined)?.username;
      if (typeof username !== "string" || !validUsername.test(username)) {
        return json(400, {
          error: "bad_request",
          reason: "Username: 3 to 32 lower-case letters, digits, - or _",
          requestId,
        });
      }
      const password = givenPassword();
      if (password === undefined) return badPassword();
      if (!(await store.create(username, await hash(password), now()))) {
        return json(409, { error: "username_taken", reason: `${username} already exists`, requestId });
      }
      audit("admin.tester_created", username);
      return json(201, { username });
    }

    const match = testerPath.exec(path);
    if (match === null) return undefined;
    const [, username = "", action] = match;
    if (!validUsername.test(username)) return notFound();

    if (method === "DELETE" && action === undefined) {
      if (!(await store.delete(username))) return notFound();
      audit("admin.tester_deleted", username);
      return json(200, { username, deleted: true });
    }
    if (action === "limits") {
      if (method !== "PUT") return notFound();
      const limits = parseLimits(jsonBody(request));
      if (limits === undefined) {
        return json(400, {
          error: "bad_request",
          reason: `Limits: whole numbers from 0 to ${maxLimit.toLocaleString("en-US")}`,
          requestId,
        });
      }
      if (!(await store.setLimits(username, limits))) return notFound();
      audit("admin.limits_changed", username);
      return json(200, { username, dailyLimit: limits.daily, monthlyLimit: limits.monthly });
    }
    if (action === "providers") {
      if (method !== "PUT") return notFound();
      const ticked = parseProviders(jsonBody(request));
      if (ticked === undefined) {
        return json(400, { error: "bad_request", reason: `Providers: a list of ${providers.join(", ")}`, requestId });
      }
      if (!(await store.setProviders(username, ticked))) return notFound();
      log.info("admin.providers_changed", { admin, target: username, providers: ticked.join(",") || "none" });
      return json(200, { username, providers: ticked });
    }
    if (method !== "POST" || action === undefined) return notFound();

    if (action === "reset-password") {
      const password = givenPassword();
      if (password === undefined) return badPassword();
      if (!(await store.resetPassword(username, await hash(password)))) return notFound();
      audit("admin.password_reset", username);
      return json(200, { username });
    }

    const status = action === "disable" ? "disabled" : "active";
    if (!(await store.setStatus(username, status))) return notFound();
    audit(status === "disabled" ? "admin.tester_disabled" : "admin.tester_enabled", username);
    return json(200, { username, status });
  };
}
