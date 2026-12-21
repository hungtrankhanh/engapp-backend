// A proxy wired to in-memory testers and a fixed signing key, with a settable clock.
import { fromFunctionUrlEvent, serve } from "../../src/shared/http";
import { hashPassword } from "../../src/shared/passwords";
import { createProxyRoute } from "../../src/proxy/routes";
import { newSigningKey } from "../../src/shared/tokens";
import { lambdaId, logSink, memoryTesterStore, urlEvent } from "../helpers";

export const password = "Rk7mPq2xWv9sTn4bHc3d";

export async function proxyWith(...testers: { username: string; status?: "active" | "disabled" }[]) {
  const { store, profiles } = memoryTesterStore();
  const hash = await hashPassword(password);
  for (const tester of testers) {
    await store.create(tester.username, hash, new Date("2026-12-01T00:00:00Z"));
    if (tester.status === "disabled") await store.setStatus(tester.username, "disabled");
  }
  const clock = { now: new Date("2026-12-21T09:00:00Z") };
  const key = newSigningKey();
  const logs = logSink();
  const route = createProxyRoute({ testers: store, signingKey: async () => key, now: () => clock.now });
  const call = (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) =>
    serve("ai-proxy", route, { write: logs.write })(
      fromFunctionUrlEvent(urlEvent(method, path, headers, body === undefined ? undefined : JSON.stringify(body)), lambdaId),
    );
  const login = (username: string, pass = password) => call("POST", "/auth/login", {}, { username, password: pass });
  const advance = (minutes: number) => (clock.now = new Date(clock.now.getTime() + minutes * 60_000));
  return { store, profiles, key, logs, call, login, advance, clock };
}
