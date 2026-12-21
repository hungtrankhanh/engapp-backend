# BE-01 Terraform foundation and deploy pipeline: implementation plan

- **Story:** [BE-01](../stories/BE-01-terraform-foundation-and-deploy-pipeline.md)
- **Status:** Planned <!-- Planned → Red → Green → Done (or Blocked) -->
- **Branch:** `main` (local commits; the owner pushes)
- **Planned:** 2026-12-21 · **Done:** —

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

- Date: —
- Command: `cd backend && npm test`; `cd infra && terraform test`
- Failing tests: —

## 3. Green (implementation, all tests passing)

- Date: —
- Result: —
- Refactor done: —

## 4. What actually changed

| File | Planned? | Note |
| --- | --- | --- |

## 5. Acceptance criteria

| # | Criterion (short) | Proven by |
| --- | --- | --- |

## 6. Notes for later stories

—
