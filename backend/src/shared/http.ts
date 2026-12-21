// Request handling shared by every Lambda: the request ID, JSON and text responses, and one
// `http.response` log line per request (docs/LOGGING.md). Routes stay plain functions to test.
import { createLogger, type Logger, type Write } from "./log";

export interface HttpRequest {
  method: string;
  path: string;
  query: string; // without the "?"
  headers: Record<string, string | undefined>;
  body: string | undefined;
  requestId: string;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  /** Sent piece by piece after `body` (an AI provider's reply relayed as it arrives). */
  stream?: AsyncIterable<Uint8Array>;
}

export type Route = (request: HttpRequest, log: Logger) => Promise<HttpResponse> | HttpResponse;

/** The parts of a Lambda Function URL event the backend reads. Header names arrive lower-case. */
export interface FunctionUrlEvent {
  rawPath: string;
  rawQueryString?: string;
  headers?: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: { http: { method: string } };
}

/** A caller's ID is kept only if it can't inject anything into a log line. */
const safeRequestId = /^[A-Za-z0-9-]{8,64}$/;

export function fromFunctionUrlEvent(event: FunctionUrlEvent, lambdaRequestId: string): HttpRequest {
  const headers = event.headers ?? {};
  const callerId = headers["x-request-id"];
  const body =
    event.body !== undefined && event.isBase64Encoded === true
      ? Buffer.from(event.body, "base64").toString("utf8")
      : event.body;
  return {
    method: event.requestContext.http.method,
    path: event.rawPath,
    query: event.rawQueryString ?? "",
    headers,
    body,
    requestId: callerId !== undefined && safeRequestId.test(callerId) ? callerId : lambdaRequestId,
  };
}

/** The request's JSON body, or undefined when it is missing or not JSON. */
export function jsonBody(request: HttpRequest): unknown {
  if (request.body === undefined || request.body === "") return undefined;
  try {
    return JSON.parse(request.body) as unknown;
  } catch {
    return undefined;
  }
}

export function text(status: number, body: string): HttpResponse {
  return { status, headers: { "content-type": "text/plain; charset=utf-8" }, body };
}

export function json(status: number, body: unknown): HttpResponse {
  return { status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

export interface ServeOptions {
  level?: string | undefined;
  write?: Write;
}

let coldStart = true;

export function serve(service: string, route: Route, { level, write }: ServeOptions = {}) {
  return async (request: HttpRequest): Promise<HttpResponse> => {
    const started = Date.now();
    const log = createLogger({ service, requestId: request.requestId, level, ...(write ? { write } : {}) });
    let response: HttpResponse;
    try {
      response = await route(request, log);
    } catch (error) {
      log.error("unhandled", { error });
      response = json(500, { error: "internal", requestId: request.requestId });
    }
    const outcome = response.status >= 500 ? log.error : response.status >= 400 ? log.warn : log.info;
    outcome("http.response", {
      method: request.method,
      path: request.path,
      status: response.status,
      durationMs: Date.now() - started,
      coldStart: coldStart || undefined,
    });
    coldStart = false;
    return { ...response, headers: { ...response.headers, "x-request-id": request.requestId } };
  };
}
