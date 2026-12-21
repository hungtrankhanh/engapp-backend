# BE-02 Admin sign-in with Cognito and the admin page shell: implementation plan

- **Story:** [BE-02](../stories/BE-02-admin-sign-in-with-cognito-and-admin-page-shell.md)
- **Status:** Green <!-- Planned → Red → Green → Done (or Blocked) -->
- **Branch:** `main` (local commits; the owner pushes)
- **Planned:** 2026-12-21 · **Done:** —

## 1. Plan (written before any code)

**Approach:** Add the `admin` Lambda with BE-01's Lambda module and shared request handling, plus a Cognito user pool that only the owner can sign in to: password plus authenticator-app MFA, through Cognito's hosted sign-in page with the code flow and PKCE. The admin page is one HTML file that the Lambda serves with its settings filled in. Every `/api/*` call checks the Cognito access token with `aws-jwt-verify`, and `GET /api/me` returns the email to prove sign-in works.

**One design point:** Cognito's app client needs the admin page's address (callback URL), which is the admin Lambda's Function URL; the Lambda needs the app client's ID to check tokens. Passing the ID as an environment variable would be a dependency loop in Terraform. So Terraform writes the page settings (pool ID, client ID, sign-in domain, region; none secret) to a plain String parameter `/engapp/admin/config`, and the Lambda reads it at start-up and keeps it for 5 minutes. The same cached-parameter helper reads the AI keys in BE-04 and BE-06.

**Reuse:** `infra/modules/lambda` (one more `module` block); `shared/http.ts` (`serve`, `json`, request ID, `http.response` line); `shared/log.ts`; `shared/stream.ts`; `test/helpers.ts`; the build action and workflows (two more `TF_VAR_*`). New shared code: `shared/params.ts` (cached Parameter Store read, reused by BE-04 to BE-06).

**Changes (least possible):**

| File | New / modified | What changes (one line) |
| --- | --- | --- |
| `backend/package.json`, `package-lock.json` | modified | Add `aws-jwt-verify`, `@aws-sdk/client-ssm`; dev `aws-sdk-client-mock` (all approved) |
| `backend/build.mjs`, `vitest.config.ts`, `src/types.d.ts` | modified/new | Build `admin`; load `.html` files as text in both esbuild and Vitest |
| `backend/src/shared/params.ts` | new | `cachedParameter(name)`: Parameter Store read, cached 5 minutes |
| `backend/src/shared/log.ts` | modified | No change expected (the `admin` and `reason` fields are already allowlisted) |
| `backend/src/admin/auth.ts` | new | Checks a Cognito access token: signature, issuer, client, `token_use`, expiry; email from `username` |
| `backend/src/admin/routes.ts` | new | `GET /` page with security headers; `/api/*` needs a token (401 + `admin.denied`); `GET /api/me` |
| `backend/src/admin/page.html` | new | Sign in / Sign out, PKCE code flow, signed-in email, empty testers area |
| `backend/src/admin/handler.ts` | new | Entry point, as the proxy's |
| `infra/modules/lambda/{main,variables}.tf` | modified | Optional extra environment variables |
| `infra/admin.tf` | new | Cognito pool, admin user, domain, app client; `/engapp/admin/config`; `admin` Lambda and its read permission |
| `infra/variables.tf`, `outputs.tf`, `queries.tf`, `terraform.tfvars.example` | modified | `admin_email`, `cognito_domain_prefix`; `admin_url`; admin log group in the saved queries |
| `infra/bootstrap/main.tf` | modified | Apply role may manage Cognito and `/engapp/admin/*` parameters |
| `.github/workflows/ci.yml`, `deploy.yml` | modified | `TF_VAR_admin_email`, `TF_VAR_cognito_domain_prefix` |
| `docs/DEPLOYMENT.md`, `docs/ARCHITECTURE.md` | modified | First sign-in steps; config parameter; decisions log |

**Tests to write first:**

| Test file | Test name | Covers |
| --- | --- | --- |
| `backend/test/admin/routes.test.ts` | `GET / serves the admin page with Sign in, its settings and security headers` | AC 1 |
| | `the page settings can't break out of their script tag` | edge, security |
| | `GET /api/me with a valid access token answers the signed-in email` | AC 2 |
| | `/api without a token answers 401 and logs admin.denied no_token` | AC 3 |
| | `an expired token answers 401 and logs admin.denied expired` | AC 3 |
| | `a token from another pool, another client, an ID token, a bad signature or garbage answers 401 bad_token` | AC 3, edge |
| | `an unknown /api path answers 401 without a token and 404 with one` | edge |
| | `a page or token check that can't load its settings answers 500, not 401` | edge |
| `backend/test/shared/params.test.ts` | `reads a parameter once and serves it from memory for 5 minutes` | scope |
| | `reads it again after 5 minutes` | scope |
| `infra/tests/admin.tftest.hcl` | `pool allows no self sign-up and requires authenticator MFA` | AC 2, 4 |
| | `admin user is the admin email and gets the temporary password by email` | AC 4 |
| | `app client uses the code flow without a secret and returns to the admin URL` | AC 2 |
| | `admin Lambda is buffered and may read only its config parameter` | scope |
| | `config parameter is a plain String holding no secret` | security |
| | `admin_email and cognito_domain_prefix are checked` | edge |
| `infra/bootstrap/tests/bootstrap.tftest.hcl` | (existing tests still pass with the new statements) | |
| Manual after the first deploy | Cognito email arrives; first sign-in asks for a new password and MFA; page shows the email; `curl /api/me` without a token → 401 | AC 2, 4 |

**Edge cases covered:** no `Authorization` header, a header without `Bearer `, expired, wrong issuer, wrong client, ID token instead of access token, bad signature, malformed token, settings that can't be loaded, settings with `</script>` in them, unknown `/api` path, wrong method on `/`.

**Security choices:** MFA is required (authenticator app; no SMS, no email codes); only an admin can create users; tokens expire after 1 hour; the browser keeps them in `sessionStorage` (gone when the tab closes), never in `localStorage` or cookies; the page sends a strict Content-Security-Policy with a per-response nonce, no framing, `no-store` and `no-referrer`. The Cognito pool uses the Lite tier and the classic hosted sign-in page: $0 at one admin.

**Out of scope (left for other stories):** testers (BE-03), keys (BE-04).

**Risks / questions:**

- Cognito's default email sender (no SES) allows a few emails a day: enough for one admin.
- A first deploy fails if the `cognito_domain_prefix` is taken by another AWS customer: Terraform then reports it and the owner picks another.

## 2. Red (tests written, seen failing)

- Date: 2026-12-21
- Command: `cd backend && npm test`; `terraform test` in `infra/` and `infra/bootstrap/`
- Failing tests (and why):
  - Backend: 19 of the 22 new tests failed with `not implemented` (typed stubs; `tsc` clean): all 5 `params` tests, and every admin page and sign-in test except the three below. Those three passed already, because a stub that throws also gives a 500 and writes no token: `the page settings can't break out of their script tag`, `a page or token check that can't load its settings answers 500, not 401`, `the token is never written to the logs`. They are kept as guards and pass for the right reason now.
  - Terraform: `pool_allows_no_self_sign_up_and_requires_authenticator_mfa` failed on the undeclared Cognito resources (the other new runs were skipped after it); bootstrap `apply_role_may_manage_cognito_and_only_admin_parameters` failed on the missing `Cognito` statement.

## 3. Green (implementation, all tests passing)

- Date: 2026-12-21
- Result: backend 52 passed, 0 failed (6 files); `tsc` clean; both Lambdas build (`admin` 674 KB with the Parameter Store client bundled, `ai-proxy` 2 KB). Terraform: `fmt -check` clean, `validate` passes, `terraform test` 15 passed (`infra`), 6 passed (`infra/bootstrap`).
- Browser check: the real admin route served locally with test settings and opened in headless Google Chrome: the script ran under the page's own CSP (0 violations) and showed the signed-out view with Sign in.
- Refactor done: none needed.

## 4. What actually changed

| File | Planned? | Note |
| --- | --- | --- |
| `backend/package.json`, `package-lock.json` | yes | `aws-jwt-verify` 5.2.1, `@aws-sdk/client-ssm` 3.1194.0, dev `aws-sdk-client-mock` 4.1.0 |
| `backend/build.mjs`, `vitest.config.ts`, `src/types.d.ts` | yes | |
| `backend/src/shared/params.ts` | yes | Also: a failed read is not cached |
| `backend/src/shared/log.ts` | yes (no change) | `admin` and `reason` were already allowlisted |
| `backend/src/admin/auth.ts`, `routes.ts`, `page.html`, `handler.ts` | yes | Cognito unreachable (`FetchError`) is a 500, not a 401 |
| `backend/test/admin/tokens.ts`, `routes.test.ts`, `test/shared/params.test.ts` | yes | Test tokens are signed with a key made at run time; nothing is fetched |
| `infra/modules/lambda/{main,variables}.tf` | yes | `environment` map |
| `infra/admin.tf`, `variables.tf`, `outputs.tf`, `queries.tf`, `terraform.tfvars.example` | yes | |
| `infra/tests/admin.tftest.hcl`, `tests/main.tftest.hcl` | yes | `main` gets the two new required variables |
| `infra/bootstrap/main.tf`, `tests/bootstrap.tftest.hcl` | yes | `Cognito` and `AdminParameters` statements |
| `.github/workflows/ci.yml`, `deploy.yml` | yes | |
| `docs/DEPLOYMENT.md`, `docs/ARCHITECTURE.md`, `docs/SEQUENCES.md` | yes (SEQUENCES no) | First sign-in steps and troubleshooting; the sign-in diagram shows the config read |

## 5. Acceptance criteria

| # | Criterion (short) | Proven by |
| --- | --- | --- |
| 1 | Not signed in: only a Sign in button | test `GET / serves the admin page with Sign in, its settings and security headers`; headless Chrome check (signed-out view, 0 CSP violations) |
| 2 | Password + MFA sign-in shows my email and Sign out | test `GET /api/me with a valid access token answers the signed-in email`; Terraform runs `pool_allows_no_self_sign_up_and_requires_authenticator_mfa`, `app_client_uses_the_code_flow_without_a_secret_and_returns_to_the_admin_url`; **manual sign-in after the first deploy** |
| 3 | `/api/*` without a valid token: 401 and `admin.denied` with the reason | tests `/api without a token (…) answers 401 and logs admin.denied no_token` (3 cases), `an expired token answers 401 and logs admin.denied expired`, `a token from … answers 401 bad_token` (5 cases), `an unknown /api path answers 401 without a token and 404 with one` |
| 4 | First deploy: temporary password emailed, new password and MFA at first sign-in | Terraform run `admin_user_is_the_admin_email_and_gets_the_temporary_password_by_email`; **manual check after the first deploy** |

Green, not Done: criteria 2 and 4 need the first real deploy.

## 6. Notes for later stories

- **Admin routes (BE-03, BE-04):** add them in `createRoute` after the sign-in check; `admin.email` is the signed-in admin for the `admin` field of audit lines.
- **Page (BE-03, BE-04):** call `api(path, options)` in `page.html`; it adds the token, signs out on 401 and shows the request ID on errors. Inline handlers (`onclick=`) are blocked by the CSP: use `addEventListener`.
- **Parameters:** `cachedParameter(name)` from `shared/params.ts` for the AI keys (BE-06) and the signing key (BE-05); each Lambda role needs `ssm:GetParameter` on just those names.
- **Bundle size:** the AWS SDK is bundled (versions pinned by the lock file); if cold starts matter, mark `@aws-sdk/*` external to use the runtime's copy.
