// The admin's tester routes: list, create, disable, enable, reset password, delete. A password is
// returned once, in the reply to create or reset; only its scrypt hash is stored.
import { json, jsonBody, type HttpRequest, type HttpResponse } from "../shared/http";
import type { Logger } from "../shared/log";
import { hashPassword, newPassword } from "../shared/passwords";
import { maxLimit, parseLimits, type Limits } from "../shared/limits";
import { validUsername, type TesterStore } from "../shared/testers";

export interface TesterRouteOptions {
  password?: () => string;
  hash?: (password: string) => Promise<string>;
  now?: () => Date;
  defaults?: Limits;
}

export type AdminRoute = (request: HttpRequest, log: Logger, admin: string) => Promise<HttpResponse | undefined>;

const testerPath = /^\/api\/testers\/([^/]+)(?:\/(disable|enable|reset-password|limits))?$/;

export function testerRoutes(
  store: TesterStore,
  {
    password = newPassword,
    hash = hashPassword,
    now = () => new Date(),
    defaults = { daily: 300, monthly: 3000 },
  }: TesterRouteOptions = {},
): AdminRoute {
  return async (request, log, admin) => {
    const { method, path, requestId } = request;
    const notFound = () => json(404, { error: "not_found", requestId });
    const audit = (event: string, target: string) => log.info(event, { admin, target });

    if (path === "/api/testers") {
      if (method === "GET") return json(200, { testers: await store.list(now()), defaults });
      if (method !== "POST") return notFound();

      const username = (jsonBody(request) as { username?: unknown } | undefined)?.username;
      if (typeof username !== "string" || !validUsername.test(username)) {
        return json(400, {
          error: "bad_request",
          reason: "Username: 3 to 32 lower-case letters, digits, - or _",
          requestId,
        });
      }
      const plain = password();
      if (!(await store.create(username, await hash(plain), now()))) {
        return json(409, { error: "username_taken", reason: `${username} already exists`, requestId });
      }
      audit("admin.tester_created", username);
      return json(201, { username, password: plain });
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
    if (method !== "POST" || action === undefined) return notFound();

    if (action === "reset-password") {
      const plain = password();
      if (!(await store.resetPassword(username, await hash(plain)))) return notFound();
      audit("admin.password_reset", username);
      return json(200, { username, password: plain });
    }

    const status = action === "disable" ? "disabled" : "active";
    if (!(await store.setStatus(username, status))) return notFound();
    audit(status === "disabled" ? "admin.tester_disabled" : "admin.tester_enabled", username);
    return json(200, { username, status });
  };
}
