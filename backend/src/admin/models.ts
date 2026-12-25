// The model for each AI (BE-11): one from the allowlist, or null for Automatic, where the app picks by task.
import { json, jsonBody } from "../shared/http";
import type { AllowedModels, ModelStore } from "../shared/models";
import { isProvider, providers } from "../shared/providers";
import type { AdminRoute } from "./testers";

const modelPath = /^\/api\/models\/([^/]+)$/;

export function modelRoutes(store: ModelStore, allowed: AllowedModels): AdminRoute {
  return async (request, log, admin) => {
    const { method, path, requestId } = request;
    const notFound = () => json(404, { error: "not_found", requestId });

    if (path === "/api/models") {
      if (method !== "GET") return notFound();
      const choices = await store.read();
      // A choice that has left the allowlist counts as Automatic, as in the proxy.
      const chosen = (choice: string | undefined, models: readonly string[]) =>
        choice !== undefined && models.includes(choice) ? choice : null;
      return json(200, {
        models: providers.map((provider) => ({
          provider,
          allowed: allowed[provider],
          chosen: chosen(choices[provider], allowed[provider]),
        })),
      });
    }

    const provider = modelPath.exec(path)?.[1];
    if (provider === undefined) return undefined;
    if (method !== "PUT" || !isProvider(provider)) return notFound();

    const model = (jsonBody(request) as { model?: unknown } | undefined)?.model;
    if (model !== null && !(typeof model === "string" && allowed[provider].includes(model))) {
      return json(400, { error: "bad_request", reason: "Pick a model from the list, or Automatic", requestId });
    }
    await store.choose(provider, model ?? undefined);
    log.info("admin.model_changed", { admin, target: provider, model: model ?? "automatic" });
    return json(200, { provider, chosen: model });
  };
}
