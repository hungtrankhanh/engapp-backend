// Reads Parameter Store values (admin config now; AI keys and the signing key later) and keeps each
// for 5 minutes, so a changed value is live within 5 minutes without a call on every request.
import { GetParameterCommand, ParameterAlreadyExists, ParameterNotFound, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

export type ReadParameter = (name: string) => Promise<string>;

let sharedClient: SSMClient | undefined;

export function ssmReader(client?: SSMClient): ReadParameter {
  return async (name) => {
    const ssm = client ?? (sharedClient ??= new SSMClient({}));
    const output = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
    const value = output.Parameter?.Value;
    if (value === undefined) throw new Error(`Parameter ${name} has no value`);
    return value;
  };
}

export interface CacheOptions {
  read?: ReadParameter;
  ttlMs?: number;
  now?: () => number;
}

export function cachedParameter(
  name: string,
  { read = ssmReader(), ttlMs = 300_000, now = Date.now }: CacheOptions = {},
): () => Promise<string> {
  let cached: { value: string; at: number } | undefined;
  return async () => {
    if (cached !== undefined && now() - cached.at < ttlMs) return cached.value;
    const value = await read(name);
    cached = { value, at: now() };
    return value;
  };
}

/**
 * Reads a SecureString, creating it from make() the first time (the token signing key, so Terraform
 * state never holds it). Created without overwrite: if two cold starts race, both use the winner's.
 */
export function createIfMissing(make: () => string, client?: SSMClient): ReadParameter {
  return async (name) => {
    const ssm = client ?? (sharedClient ??= new SSMClient({}));
    const read = ssmReader(ssm);
    try {
      return await read(name);
    } catch (error) {
      if (!(error instanceof ParameterNotFound)) throw error;
    }
    const value = make();
    try {
      await ssm.send(new PutParameterCommand({ Name: name, Value: value, Type: "SecureString", Overwrite: false, Tier: "Standard" }));
      return value;
    } catch (error) {
      if (error instanceof ParameterAlreadyExists) return read(name);
      throw error;
    }
  };
}

/** A parameter's value, or undefined when it was never created (an AI key not saved yet). */
export async function optionalParameter(get: () => Promise<string>): Promise<string | undefined> {
  try {
    return await get();
  } catch (error) {
    if (error instanceof ParameterNotFound) return undefined;
    throw error;
  }
}
