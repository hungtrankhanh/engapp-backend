// The ai-proxy's routes: health, tester sign-in (BE-05) and AI forwarding (BE-06).
import { json, text, type Route } from "../shared/http";
import { aiRoute, type AiDeps } from "./ai";
import { loginRoute, type LoginDeps } from "./login";

export type ProxyDeps = LoginDeps & AiDeps;

export function createProxyRoute(deps: ProxyDeps): Route {
  const routes = [loginRoute(deps), aiRoute(deps)];
  return async (request, log) => {
    if (request.method === "GET" && request.path === "/health") return text(200, "ok");
    for (const route of routes) {
      const response = await route(request, log);
      if (response !== undefined) return response;
    }
    return json(404, { error: "not_found", requestId: request.requestId });
  };
}
