// Connects a served route to Lambda response streaming (Function URL invoke mode RESPONSE_STREAM).
// `awslambda` is a global the Node.js Lambda runtime provides; it does not exist in tests or locally.
import type { Writable } from "node:stream";
import { fromFunctionUrlEvent, type FunctionUrlEvent, type HttpRequest, type HttpResponse } from "./http";

interface LambdaStreaming {
  streamifyResponse(
    handler: (event: FunctionUrlEvent, responseStream: Writable, context: { awsRequestId: string }) => Promise<void>,
  ): unknown;
  HttpResponseStream: {
    from(responseStream: Writable, metadata: { statusCode: number; headers: Record<string, string> }): Writable;
  };
}

export function lambdaHandler(serve: (request: HttpRequest) => Promise<HttpResponse>): unknown {
  const runtime = (globalThis as { awslambda?: LambdaStreaming }).awslambda;
  if (runtime === undefined) throw new Error("Not running in the AWS Lambda Node.js runtime");
  return runtime.streamifyResponse(async (event, responseStream, context) => {
    const response = await serve(fromFunctionUrlEvent(event, context.awsRequestId));
    const out = runtime.HttpResponseStream.from(responseStream, {
      statusCode: response.status,
      headers: response.headers,
    });
    out.write(response.body);
    try {
      if (response.stream) {
        for await (const piece of response.stream) {
          if (out.destroyed) break; // the app went away: stopping ends the provider call too
          if (!out.write(piece)) await new Promise((resolve) => (out.once("drain", resolve), out.once("close", resolve)));
        }
      }
    } finally {
      out.end();
    }
  });
}
