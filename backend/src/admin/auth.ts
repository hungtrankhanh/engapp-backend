// Checks the Cognito access token on every admin API call (signature, issuer, app client,
// token_use and expiry, by aws-jwt-verify). The admin's username is their email.
import { CognitoJwtVerifier } from "aws-jwt-verify";
import { FetchError, JwtExpiredError } from "aws-jwt-verify/error";
import type { Jwks } from "aws-jwt-verify/jwk";
import type { HttpRequest } from "../shared/http";

/** The page and token settings Terraform writes to /engapp/admin/config (none is secret). */
export interface AdminConfig {
  userPoolId: string;
  clientId: string;
  domain: string;
  region: string;
}

export type Verify = (token: string) => Promise<{ email: string }>;
export type Denied = "no_token" | "bad_token" | "expired";

/** `jwks` lets tests use their own signing key; in AWS the keys are fetched from Cognito once. */
export function cognitoVerify(config: AdminConfig, jwks?: Jwks): Verify {
  const verifier = CognitoJwtVerifier.create({
    userPoolId: config.userPoolId,
    clientId: config.clientId,
    tokenUse: "access",
  });
  if (jwks !== undefined) verifier.cacheJwks(jwks);
  return async (token) => {
    const payload = await verifier.verify(token);
    return { email: String(payload.username) };
  };
}

export async function checkAdmin(request: HttpRequest, verify: Verify): Promise<{ email: string } | { denied: Denied }> {
  const token = /^Bearer (\S+)$/.exec(request.headers["authorization"] ?? "")?.[1];
  if (token === undefined) return { denied: "no_token" };
  try {
    return await verify(token);
  } catch (error) {
    if (error instanceof FetchError) throw error; // Cognito unreachable: a server fault (500), not the caller's
    return { denied: error instanceof JwtExpiredError ? "expired" : "bad_token" };
  }
}
