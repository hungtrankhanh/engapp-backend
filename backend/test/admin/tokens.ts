// Signs Cognito-shaped JWTs with a key made for the test, so token checks run without network.
import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import type { Jwks } from "aws-jwt-verify/jwk";
import type { AdminConfig } from "../../src/admin/auth";

export const config: AdminConfig = {
  userPoolId: "ap-southeast-1_TestPool1",
  clientId: "testclient0000000000000000",
  domain: "https://engapp-admin-test.auth.ap-southeast-1.amazoncognito.com",
  region: "ap-southeast-1",
};

const kid = "test-key-1";
const pair = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
const good = pair();
const other = pair();

export const jwks: Jwks = {
  keys: [{ ...(good.publicKey.export({ format: "jwk" }) as object), kid, alg: "RS256", use: "sig" } as Jwks["keys"][number]],
};

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function accessToken(
  overrides: Record<string, unknown> = {},
  { wrongKey = false }: { wrongKey?: boolean } = {},
): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: randomUUID(),
    iss: `https://cognito-idp.${config.region}.amazonaws.com/${config.userPoolId}`,
    client_id: config.clientId,
    token_use: "access",
    scope: "openid email",
    username: "owner@example.com",
    iat: now,
    auth_time: now,
    exp: now + 3600,
    jti: randomUUID(),
    ...overrides,
  };
  const unsigned = `${b64({ alg: "RS256", kid, typ: "JWT" })}.${b64(payload)}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign((wrongKey ? other : good).privateKey);
  return `${unsigned}.${signature.toString("base64url")}`;
}
