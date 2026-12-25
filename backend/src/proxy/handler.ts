// Lambda entry point: the routes, served with the shared request handling and response streaming.
import { serve } from "../shared/http";
import { defaultLimits } from "../shared/limits";
import { allowedModels, dynamoModelStore } from "../shared/models";
import { cachedParameter, createIfMissing, optionalParameter } from "../shared/params";
import { keyParameter, providers, type Provider } from "../shared/providers";
import { lambdaHandler } from "../shared/stream";
import { dynamoTesterStore } from "../shared/testers";
import { newSigningKey } from "../shared/tokens";
import { createProxyRoute } from "./routes";

// Each key cached 5 minutes, so a key saved in the admin page is live within 5 minutes.
const keyReaders = Object.fromEntries(providers.map((p) => [p, cachedParameter(keyParameter(p))])) as Record<Provider, () => Promise<string>>;
const table = process.env["TESTERS_TABLE"] ?? "engapp-testers";

const route = createProxyRoute({
  testers: dynamoTesterStore(table),
  keys: (provider) => optionalParameter(keyReaders[provider]),
  allowedModels: allowedModels(),
  models: dynamoModelStore(table),
  defaultLimits: defaultLimits(),
  signingKey: cachedParameter(process.env["SIGNING_KEY_PARAMETER"] ?? "/engapp/token-signing-key", { read: createIfMissing(newSigningKey) }),
});

export const handler = lambdaHandler(serve("ai-proxy", route, { level: process.env["LOG_LEVEL"] }));
