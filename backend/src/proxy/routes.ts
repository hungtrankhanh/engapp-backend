// The ai-proxy's routes. BE-05 adds sign-in and BE-06 the AI forwarding.
import { json, text, type Route } from "../shared/http";

export const route: Route = (request) => {
  if (request.method === "GET" && request.path === "/health") return text(200, "ok");
  return json(404, { error: "not_found", requestId: request.requestId });
};
