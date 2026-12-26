// The tester token check every AI route uses (BE-06): a valid signature and expiry, then the
// tester's current profile, so Disable and Change password take effect at once.
import type { HttpRequest } from "../shared/http";
import type { TesterProfile, TesterStore } from "../shared/testers";
import { readToken } from "../shared/tokens";

export type Authorization =
  | { ok: true; tester: TesterProfile }
  | { ok: false; status: 401 | 403; reason: "no_token" | "bad_token" | "expired" | "revoked" | "disabled" };

export interface AuthorizeDeps {
  testers: TesterStore;
  signingKey: () => Promise<string>;
  now?: () => Date;
}

export async function authorizeTester(
  request: HttpRequest,
  { testers, signingKey, now = () => new Date() }: AuthorizeDeps,
): Promise<Authorization> {
  const header = request.headers["authorization"];
  if (header === undefined || !header.startsWith("Bearer ")) return { ok: false, status: 401, reason: "no_token" };

  const check = readToken(header.slice("Bearer ".length), await signingKey(), now());
  if (!check.ok) return { ok: false, status: 401, reason: check.reason };

  const tester = await testers.get(check.claims.sub);
  // Deleted, or the password was reset since the token was signed.
  if (tester === undefined || tester.tokenVersion !== check.claims.ver) return { ok: false, status: 401, reason: "revoked" };
  if (tester.status !== "active") return { ok: false, status: 403, reason: "disabled" };
  return { ok: true, tester };
}
