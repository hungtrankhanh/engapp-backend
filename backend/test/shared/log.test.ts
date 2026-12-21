import { describe, expect, test } from "vitest";
import { createLogger } from "../../src/shared/log";
import { logSink } from "../helpers";

describe("shared logger", () => {
  test("writes one JSON line with timestamp, level, service and event", () => {
    const sink = logSink();
    createLogger({ service: "ai-proxy", requestId: "req-12345678", write: sink.write }).info("http.response", {
      status: 200,
    });

    expect(sink.raw).toHaveLength(1);
    expect(sink.raw[0]).not.toContain("\n");
    const line = sink.lines[0]!;
    expect(line).toMatchObject({
      level: "INFO",
      service: "ai-proxy",
      event: "http.response",
      requestId: "req-12345678",
      status: 200,
    });
    expect(new Date(String(line["timestamp"])).toISOString()).toBe(line["timestamp"]);
  });

  test("drops fields that are not on the allowlist", () => {
    const sink = logSink();
    createLogger({ service: "ai-proxy", requestId: "req-12345678", write: sink.write }).info("ai.request", {
      tester: "lan",
      provider: "gemini",
      favouriteColour: "blue",
      prompt: "hello",
    });

    expect(sink.lines[0]).toMatchObject({ tester: "lan", provider: "gemini" });
    expect(sink.lines[0]).not.toHaveProperty("favouriteColour");
    expect(sink.lines[0]).not.toHaveProperty("prompt");
  });

  test("never writes an authorization header, body, password, token or key", () => {
    const sink = logSink();
    const secret = "not-a-real-secret-1234";
    createLogger({ service: "ai-proxy", requestId: "req-12345678", write: sink.write }).warn("login.failed", {
      tester: "lan",
      reason: "wrong_credentials",
      authorization: `Bearer ${secret}`,
      headers: { authorization: secret },
      body: secret,
      password: secret,
      token: secret,
      key: secret,
      apiKey: secret,
    });

    expect(sink.raw[0]).not.toContain(secret);
    expect(sink.lines[0]).toMatchObject({ tester: "lan", reason: "wrong_credentials" });
  });

  test("an error is written as name, message and stack", () => {
    const sink = logSink();
    createLogger({ service: "ai-proxy", requestId: "req-12345678", write: sink.write }).error("unhandled", {
      error: new TypeError("boom"),
    });

    expect(sink.lines[0]?.["error"]).toMatchObject({ name: "TypeError", message: "boom" });
    expect(String((sink.lines[0]?.["error"] as { stack: string }).stack)).toContain("TypeError");
  });

  test.each([
    ["DEBUG", ["DEBUG", "INFO", "WARN", "ERROR"]],
    ["INFO", ["INFO", "WARN", "ERROR"]],
    ["WARN", ["WARN", "ERROR"]],
    ["ERROR", ["ERROR"]],
    ["warn", ["WARN", "ERROR"]],
    ["LOUD", ["INFO", "WARN", "ERROR"]],
    [undefined, ["INFO", "WARN", "ERROR"]],
  ])("LOG_LEVEL %s writes %j; an unknown level means INFO", (level, expected) => {
    const sink = logSink();
    const log = createLogger({ service: "ai-proxy", requestId: "req-12345678", level, write: sink.write });
    log.debug("e");
    log.info("e");
    log.warn("e");
    log.error("e");

    expect(sink.lines.map((l) => l["level"])).toEqual(expected);
  });
});
