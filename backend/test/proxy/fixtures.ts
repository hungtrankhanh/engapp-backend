// A proxy wired to in-memory testers, a fixed signing key and a settable clock; and a stub AI
// provider (a local HTTP server) that records what reaches it.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fromFunctionUrlEvent, serve, type HttpResponse } from "../../src/shared/http";
import { hashPassword } from "../../src/shared/passwords";
import { providers, type Provider } from "../../src/shared/providers";
import { createProxyRoute } from "../../src/proxy/routes";
import { newSigningKey } from "../../src/shared/tokens";
import { allowedModels, lambdaId, logSink, memoryModelStore, memoryTesterStore, urlEvent } from "../helpers";

export const password = "Rk7mPq2xWv9sTn4bHc3d";
export const fakeKeys: Record<Provider, string> = {
  gemini: "not-a-real-gemini-key-0001",
  claude: "not-a-real-claude-key-0002",
  openai: "not-a-real-openai-key-0003",
};

export async function proxyWith(...testers: { username: string; status?: "active" | "disabled"; providers?: Provider[] | "never set" }[]) {
  const { store, profiles } = memoryTesterStore();
  const hash = await hashPassword(password);
  for (const tester of testers) {
    await store.create(tester.username, hash, new Date("2026-12-01T00:00:00Z"));
    // All three AIs unless the test says otherwise: most tests forward to each of them.
    if (tester.providers !== "never set") await store.setProviders(tester.username, tester.providers ?? providers);
    if (tester.status === "disabled") await store.setStatus(tester.username, "disabled");
  }
  const models = memoryModelStore();
  const clock = { now: new Date("2026-12-21T09:00:00Z") };
  const key = newSigningKey();
  const logs = logSink();
  const keys: Partial<Record<Provider, string>> = { ...fakeKeys };
  const upstreams: Partial<Record<Provider, string>> = {
    gemini: "http://127.0.0.1:9",
    claude: "http://127.0.0.1:9",
    openai: "http://127.0.0.1:9",
  };
  const route = createProxyRoute({
    testers: store,
    signingKey: async () => key,
    now: () => clock.now,
    keys: async (provider) => keys[provider],
    allowedModels,
    models: models.store,
    upstreams,
    timeoutMs: 2_000,
    defaultLimits: { daily: 3, monthly: 30 },
  });
  const call = (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) =>
    serve("ai-proxy", route, { write: logs.write })(
      fromFunctionUrlEvent(
        urlEvent(method, path, headers, body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body)),
        lambdaId,
      ),
    );
  const login = (username: string, pass = password) => call("POST", "/auth/login", {}, { username, password: pass });
  const token = async (username = "lan") => (JSON.parse((await login(username)).body) as { token: string }).token;
  const advance = (minutes: number) => (clock.now = new Date(clock.now.getTime() + minutes * 60_000));
  return { store, profiles, key, logs, call, login, token, advance, clock, keys, upstreams, choices: models.choices };
}

export interface Received {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
}

export async function stubProvider() {
  const received: Received[] = [];
  let respond: (req: IncomingMessage, res: ServerResponse) => void = (_req, res) => {
    res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
  };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    req.on("end", () => {
      received.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
      respond(req, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    received,
    respond: (handler: typeof respond) => (respond = handler),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** The whole response text: the body, then every streamed piece. */
export async function readAll(response: HttpResponse): Promise<string> {
  let text = response.body;
  if (response.stream) for await (const piece of response.stream) text += Buffer.from(piece).toString("utf8");
  return text;
}
