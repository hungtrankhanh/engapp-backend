import { afterEach, expect, test, vi } from "vitest";
import { lambdaHandler } from "../../src/shared/stream";
import { lambdaId, urlEvent } from "../helpers";

afterEach(() => {
  delete (globalThis as { awslambda?: unknown }).awslambda;
});

test("lambdaHandler passes status, headers and body to the response stream", async () => {
  const written: string[] = [];
  const stream = { write: vi.fn((chunk: string) => written.push(chunk)), end: vi.fn() };
  const from = vi.fn(() => stream);
  (globalThis as { awslambda?: unknown }).awslambda = {
    streamifyResponse: (fn: unknown) => fn,
    HttpResponseStream: { from },
  };
  const raw = {};

  const handler = lambdaHandler(async (request) => ({
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8", "x-request-id": request.requestId },
    body: "ok",
  })) as (event: unknown, responseStream: unknown, context: unknown) => Promise<void>;
  await handler(urlEvent("GET", "/health"), raw, { awsRequestId: lambdaId });

  expect(from).toHaveBeenCalledWith(raw, {
    statusCode: 200,
    headers: { "content-type": "text/plain; charset=utf-8", "x-request-id": lambdaId },
  });
  expect(written.join("")).toBe("ok");
  expect(stream.end).toHaveBeenCalledOnce();
});

test("a streamed body is written piece by piece after the body, then the response ends", async () => {
  const written: string[] = [];
  const stream = { write: vi.fn((chunk: Uint8Array | string) => (written.push(Buffer.from(chunk).toString()), true)), end: vi.fn(), destroyed: false };
  (globalThis as { awslambda?: unknown }).awslambda = {
    streamifyResponse: (fn: unknown) => fn,
    HttpResponseStream: { from: () => stream },
  };
  async function* pieces() {
    yield Buffer.from("one ");
    yield Buffer.from("two");
  }

  const handler = lambdaHandler(async () => ({ status: 200, headers: {}, body: "", stream: pieces() })) as (
    event: unknown,
    responseStream: unknown,
    context: unknown,
  ) => Promise<void>;
  await handler(urlEvent("POST", "/ai/x"), {}, { awsRequestId: lambdaId });

  expect(written.filter((w) => w !== "")).toEqual(["one ", "two"]);
  expect(stream.end).toHaveBeenCalledOnce();
});
