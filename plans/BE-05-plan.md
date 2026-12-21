# BE-05 Tester sign-in and tokens: implementation plan

- **Story:** [BE-05](../stories/BE-05-tester-sign-in-and-tokens.md)
- **Status:** Green <!-- Planned → Red → Green → Done (or Blocked) -->
- **Branch:** `main` (local commits; the owner pushes)
- **Planned:** 2026-12-21 · **Done:** —

## 1. Plan (written before any code)

**Approach:** `POST /auth/login` on the `ai-proxy` checks the scrypt hash (BE-03), applies the lockout, and returns a 24-hour HMAC-SHA256 token holding the username and `tokenVersion`. A shared `authorizeTester` check (used by every AI route in BE-06) verifies signature and expiry, then reads the tester to confirm they are still active and the `tokenVersion` still matches, so Disable and Reset password take effect at once. The signing key is a Parameter Store SecureString the proxy creates itself on first use.

**Design change (decisions log):** the story said Terraform creates the signing key with a write-only value. Terraform would still refresh that parameter on every plan, and the pull-request plan role can read parameters, so the key would be within reach of any pull request. Instead the proxy creates `/engapp/token-signing-key` on first use (32 random bytes, `PutParameter` without overwrite, so two cold starts can't make two keys) and both deploy roles are denied reading it, as with the AI keys. Rotating it (which signs every tester out) is deleting the parameter.

**Reuse:** `checkPassword`, `validUsername`, `TesterStore` and the in-memory store (BE-03), `cachedParameter`/`ssmReader` (BE-02), `jsonBody`, `json`, `serve`, the logger (`tester`, `reason` allowlisted), the Lambda module's `environment` and `role_name`.

**Changes (least possible):**

| File | New / modified | What changes (one line) |
| --- | --- | --- |
| `backend/src/shared/tokens.ts` | new | Sign and read tester tokens (HMAC-SHA256, constant-time compare, 24 hours) |
| `backend/src/shared/params.ts` | modified | `createdOnce(name, make)`: read a parameter, or create it once if missing |
| `backend/src/shared/testers.ts` | modified | `get(username)` and `saveSignIn(username, failures, lockedUntil?)` |
| `backend/src/proxy/login.ts` | new | `POST /auth/login`: validation, lockout, password check, token; login log lines |
| `backend/src/proxy/authorize.ts` | new | `authorizeTester`: Bearer token → active tester, or a refusal reason and status |
| `backend/src/proxy/routes.ts`, `handler.ts` | modified | `createProxyRoute(deps)`; build the store and signing key |
| `backend/src/shared/log.ts` | modified | Allowlist `lockedUntil` (the `login.locked` line, docs/LOGGING.md §3) |
| `backend/test/helpers.ts` | modified | In-memory store gets `get`/`saveSignIn` |
| `infra/main.tf` | modified | Proxy: `TESTERS_TABLE`, `SIGNING_KEY_PARAMETER`; may get/update testers and get/create only the signing key |
| `infra/bootstrap/main.tf` | modified | Deploy roles denied reading `/engapp/token-signing-key` too |
| `docs/ARCHITECTURE.md`, `docs/LOGGING.md`, `stories/BE-05…` | modified | Signing key decision; `lockedUntil` field |

**Tests to write first:**

| Test file | Test name | Covers |
| --- | --- | --- |
| `backend/test/shared/tokens.test.ts` | `a signed token reads back its tester and version until it expires 24 hours later` | AC 1, 5 |
| | `a changed payload, another key, or a malformed token is refused as bad_token` | AC 5, security |
| `backend/test/shared/params.test.ts` | `createdOnce creates the parameter only when it is missing, without overwrite` | design |
| | `createdOnce reads the other's value when two starts race` | edge |
| `backend/test/proxy/login.test.ts` | `the right password gets a token valid for 24 hours` | AC 1 |
| | `a wrong password or an unknown username gets the same 401` | AC 2 |
| | `5 wrong passwords lock the tester; the 6th try, even right, gets 423 for 15 minutes` | AC 3 |
| | `after 15 minutes the tester can sign in again and the count starts over` | AC 3, edge |
| | `a right sign-in clears earlier failures` | AC 3 |
| | `a disabled tester with the right password gets 403` | AC 4 |
| | `a bad body answers 400` | edge |
| | `each result logs login.success, login.failed with its reason, or login.locked, never the password` | AC 6 |
| `backend/test/proxy/authorize.test.ts` | `a valid token names the active tester` | AC 5 |
| | `no token, a bad token, an expired token, a reset password or a deleted tester are refused with 401` | AC 5 |
| | `a disabled tester's token is refused with 403` | AC 5 |
| `backend/test/shared/testers.test.ts` | `get reads the profile; saveSignIn stores failures and the lock, or clears them` | scope |
| `infra/tests/main.tftest.hcl` | `proxy may read and update testers and get or create only the signing key` | security |
| `infra/bootstrap/tests/bootstrap.tftest.hcl` | `neither role can read AI keys or the signing key` | security |

**Edge cases covered:** username in another case or with spaces (not found, same 401), password longer than 200 characters (400, so scrypt never runs on huge input), lock expired, unknown tester still costs one scrypt check (no timing hint), `tokenVersion` mismatch, token `exp` in the past, token signed with another key, header without `Bearer `.

**Out of scope (left for other stories):** AI forwarding (BE-06); the app side (EngApp BE-08).

**Risks / questions:** none.

## 2. Red (tests written, seen failing)

- Date: 2026-12-21
- Command: `cd backend && npm test`; `cd infra && terraform test`; `cd infra/bootstrap && terraform test`
- Failing tests (and why): 31 failed against typed stubs (`not built`): all of `login.test.ts` (19), `authorize.test.ts` (3), the four `createIfMissing` tests, store `get` and `saveSignIn`, the token tests (the file failed on the throwing `newSigningKey`), and the six health/404 route tests, which now build the proxy through the new `createProxyRoute` with a signing key. Terraform: `proxy_may_read_and_update_testers_and_get_or_create_only_the_signing_key` (resources not declared) and `neither_role_can_read_ai_keys_or_the_signing_key` (the deny named one path).

## 3. Green (implementation, all tests passing)

- Date: 2026-12-21
- Result: backend 145 passed, 0 failed (15 files), including the bundle-load test; `tsc` clean. Terraform: `fmt -check` clean, `validate` passes, `terraform test` 19 passed (`infra`), 7 passed (`infra/bootstrap`). Secret scan: none.
- Refactor done: none needed; the proxy entry point follows the admin one (defaults for the table and parameter names).

## 4. What actually changed

| File | Planned? | Note |
| --- | --- | --- |
| `backend/src/shared/tokens.ts`, `src/proxy/login.ts`, `src/proxy/authorize.ts` | yes | |
| `backend/src/shared/params.ts`, `testers.ts`, `log.ts` | yes | `createIfMissing` composes with `cachedParameter` (5-minute cache, so a rotated key is picked up) |
| `backend/src/proxy/routes.ts`, `handler.ts` | yes | |
| `backend/test/helpers.ts`, `test/shared/{tokens,params,testers}.test.ts`, `test/proxy/{login,authorize}.test.ts` | yes | |
| `backend/test/proxy/fixtures.ts` | no | One proxy-with-testers setup shared by the login, route and (next) AI tests |
| `backend/test/proxy/routes.test.ts` | no | Builds the proxy through `createProxyRoute`; adds `GET /auth/login` → 404 |
| `infra/main.tf`, `tests/admin.tftest.hcl`, `bootstrap/main.tf`, `bootstrap/tests/bootstrap.tftest.hcl` | yes | |
| `docs/ARCHITECTURE.md`, `LOGGING.md`, `SEQUENCES.md`, `DEPLOYMENT.md`, `CLAUDE.md`, story | yes | Token format without a header part; signing key decision; refusal reasons; troubleshooting rows |

## 5. Acceptance criteria

| # | Criterion (short) | Proven by |
| --- | --- | --- |
| 1 | Right password: token valid 24 hours | tests `the right password gets a token valid for 24 hours`, `a signed token reads back its tester and version until it expires 24 hours later` |
| 2 | Wrong password: 401, no hint | test `… gets the same 401` (wrong password, unknown name, other case); unknown names still run one scrypt check |
| 3 | 5 wrong: 6th gets 423 for 15 minutes | tests `5 wrong passwords lock the tester…`, `after 15 minutes the tester can sign in again…`, `a right sign-in clears earlier failures` |
| 4 | Disabled: 403 | test `a disabled tester with the right password gets 403; with a wrong one, 401` |
| 5 | Token refused when disabled or after 24 hours | tests `authorizeTester` (no, bad, expired, revoked, deleted → 401; disabled → 403) |
| 6 | `login.success` / `login.failed` (reason) / `login.locked`, never the password | test `each result logs login.success, login.failed with its reason, or login.locked, never the password` |

Checked on the first deploy (BE-10): the proxy creates `/engapp/token-signing-key` and a real sign-in works.

## 6. Notes for later stories

- **BE-06:** every AI route starts with `authorizeTester(request, deps)`; on refusal answer `{error: "unauthorized" | "disabled", reason, requestId}` with its status and log `ai.refused` with the reason. Use `fixtures.ts` `proxyWith` and sign in through `login` to get a token. The proxy role needs `ssm:GetParameter` on `/engapp/keys/*`.
- **BE-07:** `lastUsedAt` and usage counters are new `UpdateItem` calls on the same table; the proxy role already has `UpdateItem`.
- **Known limit:** the failure count is read, then written, so two wrong passwords at the same instant may count once. Fine for a few testers.
