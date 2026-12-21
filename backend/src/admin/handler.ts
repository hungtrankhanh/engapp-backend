// Lambda entry point for the admin page and its API.
import { serve } from "../shared/http";
import { defaultLimits } from "../shared/limits";
import { cachedParameter } from "../shared/params";
import { lambdaHandler } from "../shared/stream";
import type { AdminConfig } from "./auth";
import { ssmKeyStore } from "./keys";
import { createRoute } from "./routes";
import { dynamoTesterStore } from "../shared/testers";

const configText = cachedParameter(process.env["ADMIN_CONFIG_PARAMETER"] ?? "/engapp/admin/config");
const config = async (): Promise<AdminConfig> => JSON.parse(await configText()) as AdminConfig;

export const handler = lambdaHandler(serve("admin", createRoute({
    config,
    testers: dynamoTesterStore(process.env["TESTERS_TABLE"] ?? "engapp-testers"),
    keys: ssmKeyStore(),
    defaults: defaultLimits(),
  }), { level: process.env["LOG_LEVEL"] }));
