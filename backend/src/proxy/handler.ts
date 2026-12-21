// Lambda entry point: the routes, served with the shared request handling and response streaming.
import { serve } from "../shared/http";
import { cachedParameter, createIfMissing } from "../shared/params";
import { lambdaHandler } from "../shared/stream";
import { dynamoTesterStore } from "../shared/testers";
import { newSigningKey } from "../shared/tokens";
import { createProxyRoute } from "./routes";

const route = createProxyRoute({
  testers: dynamoTesterStore(process.env["TESTERS_TABLE"] ?? "engapp-testers"),
  signingKey: cachedParameter(process.env["SIGNING_KEY_PARAMETER"] ?? "/engapp/token-signing-key", { read: createIfMissing(newSigningKey) }),
});

export const handler = lambdaHandler(serve("ai-proxy", route, { level: process.env["LOG_LEVEL"] }));
