// POST /auth/login (docs/SEQUENCES.md §7): username and password in, a 24-hour token out.
// Wrong username and wrong password answer alike; 5 wrong in a row lock the tester for 15 minutes.
import { json, jsonBody, type HttpRequest, type HttpResponse } from "../shared/http";
import type { Logger } from "../shared/log";
import { checkPassword, hashPassword } from "../shared/passwords";
import { validUsername, type TesterStore } from "../shared/testers";
import { signToken } from "../shared/tokens";

export interface LoginDeps {
  testers: TesterStore;
  signingKey: () => Promise<string>;
  now?: () => Date;
}

const maxFailures = 5;
const lockMinutes = 15;

// Unknown usernames still pay for one scrypt check, so timing gives no hint that a name exists.
let dummyHash: Promise<string> | undefined;

function credentials(body: unknown): { username: string; password: string } | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { username, password } = body as Record<string, unknown>;
  if (typeof username !== "string" || typeof password !== "string") return undefined;
  if (username.length === 0 || username.length > 64 || password.length === 0 || password.length > 200) return undefined;
  return { username, password };
}

export function loginRoute({ testers, signingKey, now = () => new Date() }: LoginDeps) {
  return async (request: HttpRequest, log: Logger): Promise<HttpResponse | undefined> => {
    if (request.path !== "/auth/login" || request.method !== "POST") return undefined;
    const refuse = (status: number, error: string) => json(status, { error, requestId: request.requestId });

    const given = credentials(jsonBody(request));
    if (given === undefined) {
      return json(400, { error: "bad_request", reason: "Send JSON {username, password}", requestId: request.requestId });
    }
    const { username, password } = given;
    const at = now();

    const tester = validUsername.test(username) ? await testers.get(username) : undefined;
    if (tester?.lockedUntil !== undefined && new Date(tester.lockedUntil) > at) {
      log.warn("login.failed", { tester: username, reason: "locked" });
      const seconds = Math.ceil((new Date(tester.lockedUntil).getTime() - at.getTime()) / 1000);
      const response = refuse(423, "locked");
      return { ...response, headers: { ...response.headers, "retry-after": String(seconds) } };
    }

    const matches = await checkPassword(password, tester?.passwordHash ?? (await (dummyHash ??= hashPassword("not-a-tester"))));
    if (tester === undefined || !matches) {
      log.warn("login.failed", { tester: username, reason: "wrong_credentials" });
      if (tester !== undefined) {
        // An expired lock starts the count over.
        const failures = (tester.lockedUntil === undefined ? tester.failedSignIns : 0) + 1;
        if (failures >= maxFailures) {
          const lockedUntil = new Date(at.getTime() + lockMinutes * 60_000);
          await testers.saveSignIn(username, 0, lockedUntil);
          log.warn("login.locked", { tester: username, lockedUntil: lockedUntil.toISOString() });
        } else {
          await testers.saveSignIn(username, failures);
        }
      }
      return refuse(401, "wrong_credentials");
    }

    if (tester.status !== "active") {
      log.warn("login.failed", { tester: username, reason: "disabled" });
      return refuse(403, "disabled");
    }

    if (tester.failedSignIns !== 0 || tester.lockedUntil !== undefined) await testers.saveSignIn(username, 0);
    const { token, expiresAt } = signToken(username, tester.tokenVersion, await signingKey(), at);
    log.info("login.success", { tester: username });
    const response = json(200, { token, expiresAt: expiresAt.toISOString() });
    return { ...response, headers: { ...response.headers, "cache-control": "no-store" } };
  };
}
