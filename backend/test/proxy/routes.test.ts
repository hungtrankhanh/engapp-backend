import { describe, expect, test } from "vitest";
import { fromFunctionUrlEvent, serve } from "../../src/shared/http";
import { route } from "../../src/proxy/routes";
import { lambdaId, logSink, urlEvent } from "../helpers";

const call = (method: string, path: string) =>
  serve("ai-proxy", route, { write: logSink().write })(fromFunctionUrlEvent(urlEvent(method, path), lambdaId));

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
  ])("%s %s answers 404 JSON with the request ID", async (method, path) => {
    const response = await call(method, path);
    expect(response.status).toBe(404);
    expect(JSON.parse(response.body)).toEqual({ error: "not_found", requestId: lambdaId });
  });
});
