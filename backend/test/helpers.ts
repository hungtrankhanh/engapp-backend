// Shared test helpers: a log sink that keeps parsed lines, and a fake Function URL event.
import type { FunctionUrlEvent } from "../src/shared/http";

export function logSink() {
  const lines: Record<string, unknown>[] = [];
  const raw: string[] = [];
  const write = (line: string) => {
    raw.push(line);
    lines.push(JSON.parse(line) as Record<string, unknown>);
  };
  return { lines, raw, write };
}

export function urlEvent(
  method: string,
  rawPath: string,
  headers: Record<string, string> = {},
  body?: string,
): FunctionUrlEvent {
  return {
    rawPath,
    headers,
    ...(body === undefined ? {} : { body }),
    isBase64Encoded: false,
    requestContext: { http: { method } },
  };
}

export const lambdaId = "8f2c1e64-2d1b-4a55-9a51-6b1f0c3e7d10";
