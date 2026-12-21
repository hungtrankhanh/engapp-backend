import { describe, expect, test } from "vitest";
import { lambdaId } from "../helpers";
import { proxyWith } from "./fixtures";

const call = async (method: string, path: string) => (await proxyWith()).call(method, path);

describe("ai-proxy routes", () => {
  test("GET /health answers 200 ok as plain text", async () => {
    const response = await call("GET", "/health");
    expect(response.status).toBe(200);
    expect(response.body).toBe("ok");
    expect(response.headers["content-type"]).toBe("text/plain; charset=utf-8");
  });

  test.each([
    ["GET", "/"],
    ["GET", "/nope"],
    ["POST", "/health"],
    ["GET", "/health/extra"],
    ["GET", "/auth/login"],
  ])("%s %s answers 404 JSON with the request ID", async (method, path) => {
    const response = await call(method, path);
    expect(response.status).toBe(404);
    expect(JSON.parse(response.body)).toEqual({ error: "not_found", requestId: lambdaId });
  });
});
