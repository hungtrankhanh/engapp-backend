// POST /ai/{provider}/… (docs/SEQUENCES.md §8): check the tester's token and the model, then send the
// body to the provider with the server's key, and relay the reply as it arrives. The body is unchanged
// unless the owner chose another model for this AI (BE-11).
import { json, type HttpRequest, type HttpResponse } from "../shared/http";
import type { Logger } from "../shared/log";
import { limitsFor, type Limits } from "../shared/limits";
import type { AllowedModels, ModelStore } from "../shared/models";
import { defaultProviders, providers, type Provider } from "../shared/providers";
import { authorizeTester, type AuthorizeDeps } from "./authorize";

export interface AiDeps extends AuthorizeDeps {
  keys: (provider: Provider) => Promise<string | undefined>;
  allowedModels: AllowedModels;
  models: ModelStore;
  /** Base addresses; the real providers unless a test points elsewhere. Read on every call. */
  upstreams?: Partial<Record<Provider, string>>;
  timeoutMs?: number;
  defaultLimits: Limits;
}

interface Call {
  provider: Provider;
  upstreamPath: string; // after the base address, with the query
  body: string;
  headers: HttpRequest["headers"];
  model: string | undefined;
  stream: boolean;
}

const maxBodyBytes = 6 * 1024 * 1024;
const defaultAnthropicVersion = "2026-10-21"; // the app's ModelCatalog.claudeAPIVersion

/** Each provider: its address, how the key is sent, and the paths the app uses. */
const providerTable: Record<Provider, { base: string; auth: (key: string, headers: HttpRequest["headers"]) => Record<string, string> }> = {
  gemini: { base: "https://generativelanguage.googleapis.com", auth: (key) => ({ "x-goog-api-key": key }) },
  claude: {
    base: "https://api.anthropic.com",
    auth: (key, headers) => ({
      "x-api-key": key,
      "anthropic-version": headers["anthropic-version"] ?? defaultAnthropicVersion,
      ...(headers["anthropic-beta"] ? { "anthropic-beta": headers["anthropic-beta"] } : {}),
    }),
  },
  openai: { base: "https://api.openai.com", auth: (key) => ({ authorization: `Bearer ${key}` }) },
};

const geminiPath = /^\/ai\/gemini(\/v1beta\/models\/([A-Za-z0-9._-]+):(generateContent|streamGenerateContent))$/;

function bodyField(body: string | undefined, field: string): unknown {
  try {
    const value = JSON.parse(body ?? "") as unknown;
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>)[field] : undefined;
  } catch {
    return undefined;
  }
}

/** Which provider call this is, or undefined for a path the proxy doesn't serve. */
function match(request: HttpRequest): Call | undefined {
  if (request.method !== "POST") return undefined;
  const { headers, body = "" } = request;
  const gemini = geminiPath.exec(request.path);
  if (gemini) {
    const query = new URLSearchParams(request.query);
    query.delete("key"); // only the server's key is ever used
    const rest = query.toString();
    return { provider: "gemini", upstreamPath: gemini[1]! + (rest ? `?${rest}` : ""), body, headers, model: gemini[2], stream: gemini[3] === "streamGenerateContent" };
  }
  const plain: Record<string, Provider> = { "/ai/claude/v1/messages": "claude", "/ai/openai/v1/responses": "openai" };
  const provider = plain[request.path];
  if (provider === undefined) return undefined;
  const model = bodyField(request.body, "model");
  return {
    provider,
    upstreamPath: request.path.slice(`/ai/${provider}`.length),
    body,
    headers,
    model: typeof model === "string" ? model : undefined,
    stream: bodyField(request.body, "stream") === true,
  };
}

/** The call with another model: in Gemini's path, or in the body of the other two. */
function withModel(call: Call, model: string): Call {
  if (call.provider === "gemini") {
    return { ...call, model, upstreamPath: call.upstreamPath.replace(/\/models\/[^:]+:/, `/models/${model}:`) };
  }
  const body = { ...(JSON.parse(call.body) as Record<string, unknown>), model };
  if (call.provider === "openai") return { ...call, model, body: JSON.stringify(body) };
  // Claude's fallback fits only the model the app chose it for (Haiku models don't offer it).
  const { fallbacks: _fallbacks, ...rest } = body as Record<string, unknown>;
  const { "anthropic-beta": _beta, ...headers } = call.headers;
  return { ...call, model, body: JSON.stringify(rest), headers };
}

export function aiRoute(deps: AiDeps) {
  const { keys, models, allowedModels, timeoutMs = 55_000, defaultLimits, now = () => new Date() } = deps;

  return async (request: HttpRequest, log: Logger): Promise<HttpResponse | undefined> => {
    let call = match(request);
    if (call === undefined) return undefined;
    const { provider, stream } = call;
    let model = call.model;
    let told: Record<string, string> = {}; // what the app learns from every answer after the token check
    const refuse = (status: number, reason: string, body: Record<string, unknown>, tester?: string) => {
      log.warn("ai.refused", { tester, provider, model, status, reason });
      const response = json(status, { ...body, requestId: request.requestId });
      return { ...response, headers: { ...response.headers, ...told } };
    };

    const authorization = await authorizeTester(request, deps);
    if (!authorization.ok) {
      return authorization.status === 403
        ? refuse(403, authorization.reason, { error: "disabled" })
        : refuse(401, authorization.reason, { error: "unauthorized", reason: authorization.reason });
    }
    const tester = authorization.tester.username;

    // The AIs the app may use now, first choice first: ticked by the owner and with a saved key (BE-12).
    const allowed = authorization.tester.providers ?? defaultProviders;
    const ticked = providers.filter((name) => allowed.includes(name));
    const saved = await Promise.all(ticked.map(keys));
    told = { "x-engapp-ai": ticked.filter((_, index) => saved[index] !== undefined).join(",") };
    // 409, as the app signs the tester out on a 403.
    if (!ticked.includes(provider)) return refuse(409, "provider_not_allowed", { error: "provider_not_allowed" }, tester);

    if (Buffer.byteLength(request.body ?? "") > maxBodyBytes) return refuse(413, "too_large", { error: "too_large" }, tester);
    if (model === undefined) return refuse(400, "no_model", { error: "bad_request", reason: "The JSON body needs a model" }, tester);
    if (!allowedModels[provider].includes(model)) {
      return refuse(404, "model_not_allowed", { error: "not_found", reason: "model_not_allowed" }, tester);
    }
    const key = saved[ticked.indexOf(provider)];
    if (key === undefined) return refuse(503, "no_key", { error: "no_key" }, tester);

    const chosen = (await models.read())[provider];
    if (chosen !== undefined && chosen !== model && allowedModels[provider].includes(chosen)) {
      call = withModel(call, chosen);
      model = chosen;
    }

    // Counted last, so a refused call never uses the tester's quota.
    const count = await deps.testers.countRequest(tester, now(), limitsFor(authorization.tester, defaultLimits));
    if (count === "missing") return refuse(401, "revoked", { error: "unauthorized", reason: "revoked" }, tester);
    if (count !== "counted") {
      told["x-engapp-limit"] = count; // tells it from a provider's own 429
      return refuse(429, `${count}_limit`, { error: "limit_reached", reason: count }, tester);
    }

    log.info("ai.request", { tester, provider, model, stream });
    const started = Date.now();
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(new Error("timeout")), timeoutMs);
    const base = deps.upstreams?.[provider] ?? providerTable[provider].base;

    let upstream: Response;
    try {
      upstream = await fetch(base + call.upstreamPath, {
        method: "POST",
        headers: { "content-type": "application/json", ...providerTable[provider].auth(key, call.headers) },
        body: call.body,
        signal: abort.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      const reason = abort.signal.aborted ? "timeout" : "upstream_error";
      log.error("ai.response", { tester, provider, model, status: 502, reason, error, durationMs: Date.now() - started });
      const response = json(502, { error: "upstream_unreachable", requestId: request.requestId });
      return { ...response, headers: { ...response.headers, ...told } };
    }

    const upstreamRequestId = upstream.headers.get("request-id") ?? upstream.headers.get("x-request-id") ?? undefined;
    const headers: Record<string, string> = { ...told, "content-type": upstream.headers.get("content-type") ?? "application/json" };
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter !== null) headers["retry-after"] = retryAfter;

    async function* relay(): AsyncGenerator<Uint8Array> {
      let firstByteMs: number | undefined;
      let bytes = 0;
      let finished = false;
      let reason = "client_closed";
      const reader = upstream.body?.getReader();
      try {
        if (reader === undefined) {
          finished = true;
          return;
        }
        for (;;) {
          let piece: Awaited<ReturnType<typeof reader.read>>;
          try {
            piece = await reader.read();
          } catch {
            reason = abort.signal.aborted ? "timeout" : "upstream_closed";
            return;
          }
          if (piece.done) {
            finished = true;
            return;
          }
          firstByteMs ??= Date.now() - started;
          bytes += piece.value.byteLength;
          yield piece.value;
        }
      } finally {
        clearTimeout(timer);
        if (!finished) {
          abort.abort();
          log.warn("ai.stream_aborted", { tester, provider, model, reason, bytes });
        }
        const outcome = upstream.status >= 500 ? log.error : upstream.status >= 400 ? log.warn : log.info;
        outcome("ai.response", {
          tester,
          provider,
          model,
          status: upstream.status,
          upstreamStatus: upstream.status,
          upstreamRequestId,
          durationMs: Date.now() - started,
          firstByteMs,
        });
      }
    }

    return { status: upstream.status, headers, body: "", stream: relay() };
  };
}
