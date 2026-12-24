# BE-01 Terraform foundation and deploy pipeline: implementation plan

- **Story:** [BE-01](../stories/BE-01-terraform-foundation-and-deploy-pipeline.md)
- **Status:** Green <!-- Planned → Red → Green → Done (or Blocked) -->
- **Branch:** `main` (local commits; the owner pushes)
- **Planned:** 2026-12-21 · **Done:** —

> Revised 2026-12-25: deploys run from the owner's Mac; the GitHub OIDC provider, deploy roles and `deploy.yml` were removed (decisions log in `docs/ARCHITECTURE.md`). The sections below record what was built at the time.

## 1. Plan (written before any code)

**Approach:** Build the smallest thing that can be deployed and investigated: one `ai-proxy` Lambda that answers `GET /health`, built by esbuild and created by Terraform, with the shared logger and request ID from the start because every later story uses them. The handler's logic is a plain function `handle(request) → response` that the tests call directly; a thin adapter connects it to Lambda's response streaming. The bootstrap creates the state bucket and two GitHub roles (plan for pull requests, apply for `main`), so a pull request can never change AWS.

**Reuse:** nothing exists yet. This story adds the shared code every later story reuses: `shared/log.ts` (logger), `shared/http.ts` (request ID, JSON responses, the `HttpRequest`/`HttpResponse` types), `shared/stream.ts` (Lambda streaming adapter), and the Terraform pattern for one Lambda (`infra/modules/lambda/`), so BE-02 adds the admin Lambda with one `module` block.

**Changes (least possible):**

| File | New / modified | What changes (one line) |
| --- | --- | --- |
| `backend/package.json`, `package-lock.json`, `tsconfig.json`, `vitest.config.ts` | new | TypeScript project; scripts `test`, `typecheck`, `build` |
| `backend/build.mjs` | new | esbuild: `src/proxy/handler.ts` → `dist/proxy/index.mjs` (Node 22, ESM, minified, no source in logs) |
| `backend/src/shared/log.ts` | new | JSON-line logger: allowlisted fields, level from `LOG_LEVEL`, written straight to stdout |
| `backend/src/shared/http.ts` | new | Request/response types, request ID (caller's if safe, else Lambda's), `json()` and `text()` responses with `x-request-id` |
| `backend/src/shared/stream.ts` | new | Adapter from `handle()` to `awslambda.streamifyResponse` (Function URL streaming) |
| `backend/src/proxy/handler.ts` | new | Routes `GET /health` → `ok`; anything else → 404 JSON; logs `http.request`/`http.response`, `unhandled` → 500 |
| `infra/bootstrap/*.tf`, `terraform.tfvars.example` | new | State bucket (private, versioned, encrypted, TLS only); GitHub OIDC provider; `engapp-plan` and `engapp-apply` roles |
| `infra/versions.tf`, `backend.tf`, `providers.tf`, `variables.tf`, `outputs.tf`, `terraform.tfvars.example` | new | Pinned providers, S3 backend with `use_lockfile`, placeholder variables, `ai_proxy_url` output |
| `infra/modules/lambda/*.tf` | new | One Lambda: zip, IAM role (logs only), 30-day log group, function (arm64, 256 MB), Function URL, public-URL permissions |
| `infra/main.tf`, `infra/queries.tf` | new | The `ai-proxy` module (`RESPONSE_STREAM`); the 7 saved Logs Insights queries |
| `infra/tests/main.tftest.hcl` | new | `terraform test` with a mocked AWS provider: settings that matter are asserted |
| `.github/workflows/ci.yml`, `deploy.yml` | new | PR: tests, build, fmt, validate, `terraform test`, plan. `main`: same, apply, `curl /health` |
| `docs/DEPLOYMENT.md`, `docs/LOGGING.md`, `docs/ARCHITECTURE.md` | modified | Two roles, the logging format choice (below), decisions log |

**Tests to write first:**

| Test file | Test name | Covers |
| --- | --- | --- |
| `backend/test/proxy/handler.test.ts` | `GET /health answers 200 ok as plain text` | AC 3 |
| | `an unknown path answers 404 JSON with the request ID` | story test |
| | `a wrong method on /health answers 404` | edge |
| | `every response carries x-request-id, the caller's when it is safe` | AC 5 |
| | `an unsafe or too long caller ID is replaced by the Lambda request ID` | AC 5, edge |
| | `a thrown error answers 500 without the error text and logs unhandled` | edge, security |
| | `the request's log lines carry the same request ID as the response` | AC 5 |
| `backend/test/shared/log.test.ts` | `writes one JSON line with timestamp, level, service and event` | AC 5 |
| | `drops fields that are not on the allowlist` | AC 5 |
| | `never writes an authorization header, body, password, token or key` | AC 5, security |
| | `skips lines below LOG_LEVEL; an unknown LOG_LEVEL means INFO` | edge |
| `infra/tests/main.tftest.hcl` | `proxy is arm64, 256 MB, nodejs22.x, streamed URL` | scope |
| | `log group keeps 30 days by default` | scope |
| | `log_level must be DEBUG, INFO, WARN or ERROR` | edge |
| | `seven saved queries under engapp/` | scope |
| `infra/bootstrap/tests/bootstrap.tftest.hcl` | `plan role trusts only pull requests, apply role only main` | AC 1, 2 |
| | `state bucket blocks public access and is versioned` | AC 4, security |
| CI (`ci.yml`) | `terraform fmt -check`, `validate` fail the job | AC 2 |
| Manual after the first deploy | `curl $ai_proxy_url/health` → `ok`, then find its lines by `x-request-id` | AC 1, 3, 5 |

**Design choices (good practice):**

- **Two deploy roles.** `engapp-plan` (pull requests): `ReadOnlyAccess`, plus an explicit deny on reading `/engapp/*` parameter values and on `kms:Decrypt`, so a pull request can never see a secret or change AWS; it plans with `-lock=false`. `engapp-apply` (`main` only): may manage only resources named `engapp-*` (Lambda, IAM roles, logs, queries) and the state file. Later stories add DynamoDB, Cognito and SSM rights to it.
- **Logging format:** Lambda's "JSON" log format wraps our object inside a `message` field, which makes queries awkward. The logger writes each line as one flat JSON object straight to stdout and the function keeps Lambda's Text format; Logs Insights discovers the fields of a JSON line automatically, and the queries in `docs/LOGGING.md` stay as written. The level filter is ours (`LOG_LEVEL` from the `log_level` variable). Lambda's own `START`/`END`/`REPORT` lines stay (three per request, useful for memory and duration).
- **AI keys are not Terraform resources (affects BE-04).** If Terraform managed `/engapp/keys/*`, the key values would be read into the state file. The admin Lambda will create those parameters on first save; Terraform only grants access to the path. Only the token-signing key (BE-05) is Terraform-made, with a write-only value that never enters state.
- **Public Function URL.** Auth type `NONE` (the code checks tokens from BE-05 on); AWS needs both `lambda:InvokeFunctionUrl` and `lambda:InvokeFunction` permissions for a public URL, the second limited to calls made through the URL.
- **Request ID:** accepted from the caller only if it matches `[A-Za-z0-9-]{8,64}`; otherwise the Lambda request ID is used, so a caller can't inject text into logs.

**Edge cases covered:** wrong method, unknown path, unsafe/long/missing caller request ID, thrown error (500, no error text in the response), bad `LOG_LEVEL`, fields outside the allowlist.

**Out of scope (left for other stories):** admin Lambda, Cognito, DynamoDB (BE-02, BE-03); keys and their permissions (BE-04); tokens and the signing key (BE-05); AI forwarding (BE-06).

**Risks / questions:**

- Needs Terraform 1.11+ on the Mac for `terraform test`/`validate` (not installed at planning time). The AWS CLI is only needed for the owner's bootstrap and `aws logs tail`.
- The first real `apply` waits for the owner's AWS account; until then the story can reach Green, not Done (plans/README.md).

## 2. Red (tests written, seen failing)

- Date: 2026-12-21
- Command: `cd backend && npm test`; `terraform test` in `infra/` and `infra/bootstrap/`
- Failing tests (and why):
  - Backend, 30 of 30 failed with `not implemented`: the modules existed only as typed signatures, so the tests compiled (`tsc` clean) and failed on the missing behaviour. Includes every test in the table above (`GET /health answers 200 ok as plain text`, `an unknown path answers 404 JSON with the request ID`, the six unsafe-request-ID cases, `a thrown error answers 500 without the error text and logs unhandled`, `drops fields that are not on the allowlist`, `never writes an authorization header, body, password, token or key`, the seven LOG_LEVEL cases, `lambdaHandler passes status, headers and body to the response stream`).
  - Terraform: `infra` failed with "Module not installed" (no `modules/lambda` yet); `infra/bootstrap` failed with "Reference to undeclared resource" for the roles, bucket and policies.

## 3. Green (implementation, all tests passing)

- Date: 2026-12-21
- Result: backend 30 passed, 0 failed (4 files); `tsc --noEmit` clean; build 2 KB bundle. Terraform: `fmt -check` clean, `validate` passes in both folders, `terraform test` 7 passed (`infra`) and 5 passed (`infra/bootstrap`), against mocked providers.
- Bundle smoke test: the built `dist/proxy/index.mjs`, loaded the way the Lambda runtime loads it (fake `awslambda` global), answered `/health` with 200 `ok` and the caller's `x-request-id`, and an unknown path with 404 JSON; each wrote one `http.response` JSON line.
- Refactor done: none needed. Two test fixes, not behaviour changes: a run-block name with spaces (invalid in HCL), and runs that assert on ARNs now use mocked `apply` with realistic mock ARNs, because ARNs are unknown at plan time.

## 4. What actually changed

| File | Planned? | Note |
| --- | --- | --- |
| `backend/package.json`, `package-lock.json`, `tsconfig.json`, `vitest.config.ts`, `build.mjs` | yes | TypeScript 7.1, Vitest 5.1, esbuild 0.28, `@types/node` 22, `@types/aws-lambda` (all approved) |
| `backend/src/shared/log.ts`, `http.ts`, `stream.ts` | yes | |
| `backend/src/proxy/routes.ts`, `handler.ts` | yes | Routes split from the entry point so tests import them without the Lambda runtime |
| `backend/test/helpers.ts`, `test/shared/*.test.ts`, `test/proxy/routes.test.ts` | yes | One shared helper for the log sink and fake events |
| `infra/bootstrap/*.tf`, `terraform.tfvars.example`, `tests/bootstrap.tftest.hcl` | yes | Roles named `engapp-github-plan`/`-apply`, so the apply role (which manages `engapp-lambda-*`) can't change itself |
| `infra/*.tf`, `modules/lambda/*.tf`, `tests/*.tftest.hcl`, `terraform.tfvars.example` | yes | `.terraform.lock.hcl` in both folders committed (pins provider hashes) |
| `.github/actions/build/action.yml` | no | Shared steps of both workflows (tests, build, fmt, validate, `terraform test`), written once |
| `.github/workflows/ci.yml`, `deploy.yml` | yes | Actions pinned to commit SHAs; plan in the run summary; deploy checks `/health` and `x-request-id` |
| `.gitignore` | no | Ignores `infra/.build/` (the zips Terraform makes) |
| `docs/ARCHITECTURE.md`, `docs/LOGGING.md`, `docs/DEPLOYMENT.md`, `docs/SEQUENCES.md` | yes (SEQUENCES no) | Runtime, roles, log format, key parameters, `http.response` event; the set-up diagram names both roles |
| `CLAUDE.md`, `README.md`, `stories/BE-04-…md` | no | Same decisions where they were stated: Node 24, key parameters created by the admin Lambda |

## 5. Acceptance criteria

| # | Criterion (short) | Proven by |
| --- | --- | --- |
| 1 | Merge to `main` applies via GitHub OIDC, no stored keys | `deploy.yml` (OIDC, apply role); bootstrap test `plan_role_trusts_only_pull_requests_and_apply_role_only_main`; **manual check after the first deploy (pending the owner's AWS account)** |
| 2 | Pull request shows the plan, fails on bad Terraform | `ci.yml` (`fmt -check`, `validate`, `terraform test`, plan in summary); **manual check on the first pull request** |
| 3 | `GET /health` on the deployed URL answers `ok` | test `GET /health answers 200 ok as plain text`; bundle smoke test; deploy step "Check /health"; **manual `curl` after the first deploy** |
| 4 | No secret, access key or real account ID in the repo | Secret scan of every committed file (none; only the `123456789012` placeholder); `allowed_account_ids` guard; no AWS keys anywhere (OIDC) |
| 5 | `x-request-id` on every response; that request's log lines carry it, JSON, allowlisted | tests `every response carries x-request-id`, `the request's log lines carry the same request ID as the response`, the unsafe-ID cases, `drops fields that are not on the allowlist`, `never writes an authorization header…`; deploy step checks the header |

Green, not Done: criteria 1–3 need the first real deploy (plans/README.md).

## 6. Notes for later stories

- **New Lambda (BE-02):** add a `module "admin"` block (`invoke_mode = "BUFFERED"`, `timeout_seconds = 10`), add `"admin"` to `build.mjs`, and add its log group to `local.log_groups` in `queries.tf`.
- **Lambda permissions:** attach DynamoDB / Parameter Store policies to `module.<name>.role_name`. The bootstrap's apply role then needs matching rights (`dynamodb:*` on `table/engapp-*`, `ssm:*Parameter*` on `parameter/engapp/*` except reading keys, `cognito-idp:*`): add them in `infra/bootstrap/main.tf`; the owner re-applies the bootstrap from the Mac.
- **Routes:** a route is `(request, log) => HttpResponse`; `serve()` adds `x-request-id`, the `http.response` line and the 500 for thrown errors. New log fields go in the allowlist in `log.ts` and in `docs/LOGGING.md` §2 together.
- **Streaming (BE-06):** `shared/stream.ts` writes a whole body today; BE-06 extends `HttpResponse.body` to also accept an async iterable and writes chunks as they come.
- **Signing key (BE-05):** if a SecureString with `value_wo` needs decryption during plan, the plan role's deny only covers `/engapp/keys/*`, so it is not blocked.
