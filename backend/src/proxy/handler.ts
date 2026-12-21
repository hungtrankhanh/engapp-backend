// Lambda entry point: the routes, served with the shared request handling and response streaming.
import { serve } from "../shared/http";
import { lambdaHandler } from "../shared/stream";
import { route } from "./routes";

export const handler = lambdaHandler(serve("ai-proxy", route, { level: process.env["LOG_LEVEL"] }));
