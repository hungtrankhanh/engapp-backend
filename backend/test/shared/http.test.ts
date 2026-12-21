import { describe, expect, test } from "vitest";
import { fromFunctionUrlEvent, json, serve, text } from "../../src/shared/http";
import { lambdaId, logSink, urlEvent } from "../helpers";

describe("request ID", () => {
  test("a safe caller x-request-id is used", () => {
    const request = fromFunctionUrlEvent(
      urlEvent("GET", "/health", { "x-request-id": "6F1C2A9B-app-0001" }),
      lambdaId,
    );
    expect(request.requestId).toBe("6F1C2A9B-app-0001");
  });

  test.each([
    ["missing", undefined],
    ["too short", "abc"],
    ["too long", "a".repeat(65)],
    ["with spaces", "abc def ghi jkl"],
    ["with a line break", "abcdefgh\n{\"level\":\"ERROR\"}"],
    ["with quotes", "abcdefgh\"injected"],
  ])("an unsafe caller ID (%s) is replaced by the Lambda request ID", (_name, id) => {
    const headers: Record<string, string> = id === undefined ? {} : { "x-request-id": id };
    expect(fromFunctionUrlEvent(urlEvent("GET", "/health", headers), lambdaId).requestId).toBe(lambdaId);
  });

  test("the query string is kept apart from the path", () => {
    expect(fromFunctionUrlEvent(urlEvent("POST", "/ai/gemini/x:streamGenerateContent?alt=sse"), lambdaId)).toMatchObject({
      path: "/ai/gemini/x:streamGenerateContent",
      query: "alt=sse",
    });
    expect(fromFunctionUrlEvent(urlEvent("GET", "/health"), lambdaId).query).toBe("");
  });

  test("a base64 body is decoded", () => {
    const event = { ...urlEvent("POST", "/x", {}, Buffer.from("hi").toString("base64")), isBase64Encoded: true };
    expect(fromFunctionUrlEvent(event, lambdaId).body).toBe("hi");
  });
});

describe("responses", () => {
  test("text and json set the content type", () => {
    expect(text(200, "ok")).toEqual({ status: 200, headers: { "content-type": "text/plain; charset=utf-8" }, body: "ok" });
    expect(json(404, { error: "not_found" })).toEqual({
      status: 404,
      headers: { "content-type": "application/json" },
      body: '{"error":"not_found"}',
    });
  });
});

describe("serve", () => {
  const request = (headers: Record<string, string> = {}) =>
    fromFunctionUrlEvent(urlEvent("GET", "/health", headers), lambdaId);

  test("every response carries x-request-id", async () => {
    const sink = logSink();
    const response = await serve("ai-proxy", () => text(200, "ok"), { write: sink.write })(
      request({ "x-request-id": "6F1C2A9B-app-0001" }),
    );
    expect(response.headers["x-request-id"]).toBe("6F1C2A9B-app-0001");
  });

  test("the request's log lines carry the same request ID as the response", async () => {
    const sink = logSink();
    const response = await serve(
      "ai-proxy",
      (_req, log) => {
        log.info("ai.request", { provider: "gemini" });
        return text(200, "ok");
      },
      { write: sink.write },
    )(request());

    expect(sink.lines.length).toBeGreaterThanOrEqual(2);
    for (const line of sink.lines) expect(line["requestId"]).toBe(response.headers["x-request-id"]);
    expect(sink.lines.at(-1)).toMatchObject({
      event: "http.response",
      service: "ai-proxy",
      method: "GET",
      path: "/health",
      status: 200,
    });
    expect(typeof sink.lines.at(-1)?.["durationMs"]).toBe("number");
  });

  test("a thrown error answers 500 without the error text and logs unhandled", async () => {
    const sink = logSink();
    const response = await serve(
      "ai-proxy",
      () => {
        throw new Error("database password is hunter2");
      },
      { write: sink.write },
    )(request());

    expect(response.status).toBe(500);
    expect(JSON.parse(response.body)).toEqual({ error: "internal", requestId: lambdaId });
    expect(response.body).not.toContain("hunter2");
    expect(sink.lines.find((l) => l["event"] === "unhandled")).toMatchObject({ level: "ERROR" });
    expect(sink.lines.at(-1)).toMatchObject({ event: "http.response", status: 500, level: "ERROR" });
  });

  test("a 4xx response is logged as WARN", async () => {
    const sink = logSink();
    await serve("ai-proxy", () => json(404, { error: "not_found" }), { write: sink.write })(request());
    expect(sink.lines.at(-1)).toMatchObject({ event: "http.response", status: 404, level: "WARN" });
  });
});
