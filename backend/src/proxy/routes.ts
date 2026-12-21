// The ai-proxy's routes: health, tester sign-in (BE-05). BE-06 adds the AI forwarding.
import { json, text, type Route } from "../shared/http";
import { loginRoute, type LoginDeps } from "./login";

export type ProxyDeps = LoginDeps;

export function createProxyRoute(deps: ProxyDeps): Route {
  const login = loginRoute(deps);
  return async (request, log) => {
    if (request.method === "GET" && request.path === "/health") return text(200, "ok");
    return (await login(request, log)) ?? json(404, { error: "not_found", requestId: request.requestId });
  };
}
