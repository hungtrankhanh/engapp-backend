// The AI keys: saved from the admin page to Parameter Store as SecureStrings, and listed only as
// "set / not set" with the time of the last change. The admin Lambda can write keys but not read them.
import { DescribeParametersCommand, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { json, jsonBody } from "../shared/http";
import { isProvider, keyParameter, providers, type Provider } from "../shared/providers";
import type { AdminRoute } from "./testers";

export interface KeyStatus {
  provider: Provider;
  set: boolean;
  updatedAt?: string;
}

export interface KeyStore {
  save(provider: Provider, key: string): Promise<void>;
  status(): Promise<KeyStatus[]>;
}

export function ssmKeyStore(client: SSMClient = new SSMClient({})): KeyStore {
  return {
    async save(provider, key) {
      await client.send(
        new PutParameterCommand({
          Name: keyParameter(provider),
          Value: key,
          Type: "SecureString", // encrypted with the AWS-managed aws/ssm key
          Overwrite: true,
          Tier: "Standard",
        }),
      );
    },
    async status() {
      const changed = new Map<string, string>();
      let next: string | undefined;
      do {
        const page = await client.send(
          new DescribeParametersCommand({
            ParameterFilters: [{ Key: "Name", Option: "BeginsWith", Values: ["/engapp/keys/"] }],
            ...(next ? { NextToken: next } : {}),
          }),
        );
        for (const parameter of page.Parameters ?? []) {
          if (parameter.Name) changed.set(parameter.Name, parameter.LastModifiedDate?.toISOString() ?? "");
        }
        next = page.NextToken;
      } while (next !== undefined);
      return providers.map((provider) => {
        const updatedAt = changed.get(keyParameter(provider));
        return updatedAt === undefined ? { provider, set: false } : { provider, set: true, ...(updatedAt ? { updatedAt } : {}) };
      });
    },
  };
}

const keyPath = /^\/api\/keys\/([^/]+)$/;

export function keyRoutes(store: KeyStore): AdminRoute {
  return async (request, log, admin) => {
    const { method, path, requestId } = request;
    const notFound = () => json(404, { error: "not_found", requestId });

    if (path === "/api/keys") return method === "GET" ? json(200, { keys: await store.status() }) : notFound();

    const provider = keyPath.exec(path)?.[1];
    if (provider === undefined) return undefined;
    if (method !== "PUT" || !isProvider(provider)) return notFound();

    const raw = (jsonBody(request) as { key?: unknown } | undefined)?.key;
    const key = typeof raw === "string" ? raw.trim() : "";
    if (key.length < 20 || key.length > 512 || /\s/.test(key)) {
      return json(400, {
        error: "bad_request",
        reason: "Paste the whole key: 20 to 512 characters, no spaces or line breaks",
        requestId,
      });
    }
    await store.save(provider, key);
    log.info("admin.key_saved", { admin, target: provider });
    return json(200, { provider, set: true });
  };
}
