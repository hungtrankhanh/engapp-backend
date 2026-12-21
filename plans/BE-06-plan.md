# BE-06 AI proxy: forward Gemini, Claude and OpenAI calls with streaming: implementation plan

- **Story:** [BE-06](../stories/BE-06-ai-proxy-forward-gemini-claude-openai-with-streaming.md)
- **Status:** Green <!-- Planned → Red → Green → Done (or Blocked) -->
- **Branch:** `main` (local commits; the owner pushes)
- **Planned:** 2026-12-21 · **Done:** —

## 1. Plan (written before any code)

**Approach:** one `aiRoute` matches the three provider paths, then runs the same steps for each: token check (`authorizeTester`, BE-05), model on the allowlist (from the Gemini path, or the `model` field of the Claude and OpenAI body), 6 MB check, key from Parameter Store, then `fetch` to the provider with the body unchanged and only the auth header swapped. The provider's status, content type and body are relayed as a stream for every call (streamed or not), so there is one code path; `HttpResponse` gains an optional `stream` that the Lambda entry point pipes into the Function URL response stream. A small table describes each provider (base URL, auth header, where the model is), so adding a provider is one entry.

**Reuse:** `authorizeTester`, `proxyWith` test fixture, `cachedParameter`/`ssmReader`, `keyParameter`, `providers`, the logger, `serve`, `json`.

**Changes (least possible):**

| File | New / modified | What changes (one line) |
| --- | --- | --- |
| `backend/src/proxy/ai.ts` | new | Provider table, `aiRoute`: match, authorize, allowlist, size, key, forward, relay with logs |
| `backend/src/shared/http.ts` | modified | `HttpRequest.query` (Gemini's `alt=sse`); `HttpResponse.stream?` |
| `backend/src/shared/stream.ts` | modified | Pipe `response.stream` into the Lambda response stream |
| `backend/src/shared/log.ts` | modified | Allowlist `bytes` (`ai.stream_aborted`, docs/LOGGING.md §3) |
| `backend/src/proxy/routes.ts`, `handler.ts` | modified | Add `aiRoute`; keys, allowlist and provider addresses from the environment |
| `backend/test/helpers.ts`, `test/proxy/fixtures.ts` | modified | Query strings in fake events; a stub provider server and a token |
| `infra/main.tf`, `variables.tf`, `modules/lambda/*` | modified | `ALLOWED_MODELS` from `allowed_models`; `GetParameter` on `/engapp/keys/*`; optional reserved concurrency |
| `docs/ARCHITECTURE.md`, `LOGGING.md`, `DEPLOYMENT.md` | modified | Error bodies, `bytes`, concurrency decision |

**Tests to write first:**

| Test file | Test name | Covers |
| --- | --- | --- |
| `backend/test/proxy/ai.test.ts` | `a Gemini streaming reply arrives in pieces as Gemini sends it` | AC 1 |
| | `Gemini, Claude and OpenAI each get the body unchanged with their own key header and never the tester's token` (each provider) | AC 2 |
| | `a non-streaming call returns the provider's JSON and status` | scope |
| | `a model not on the allowlist or an unknown path answers 404 and sends nothing` | AC 3 |
| | `no token or a bad token answers 401, a disabled tester 403, and nothing is sent` | AC 4 |
| | `a provider error status and body reach the app unchanged` (429, 500) | AC 5 |
| | `no key saved for the provider answers 503 and sends nothing` | AC 6 |
| | `an unreachable provider answers 502` | edge |
| | `a body over 6 MB answers 413; a Claude body without a model answers 400` | edge |
| | `no body, key or token appears in any log line` | AC 7 |
| | `ai.request and ai.response share the request ID and record provider, model, status, upstream status and request ID, durationMs and firstByteMs` | AC 8 |
| | `a refusal logs ai.refused with its reason` | AC 8 |
| | `a stream the app stops reading logs ai.stream_aborted with client_closed` | AC 8 |
| `backend/test/shared/stream.test.ts` | `a streamed body is written piece by piece, then the response ends` | scope |
| `backend/test/shared/http.test.ts` | `the query string is kept apart from the path` | scope |
| `infra/tests/admin.tftest.hcl` | `proxy may read AI keys, gets the model allowlist, and reserved concurrency is optional` | security, scope |

**Edge cases covered:** Gemini's `key=` query parameter dropped (only the proxy's key is used), `anthropic-version` passed through (the app's own default when missing), the tester's `authorization` never forwarded, upstream timeout before 55 s, a stream the provider breaks mid-way (`upstream_closed`).

**Out of scope (left for other stories):** limits and usage counts (BE-07); the app side (EngApp BE-09).

**Risks / questions:** reserved concurrency: new AWS accounts often have a total of 10, and AWS refuses any reservation that leaves fewer than 10 unreserved, so a default of 10 would fail the first deploy. The variable defaults to unset (documented); BE-07's per-tester limits are the cost guard.

## 2. Red (tests written, seen failing)

- Date: 2026-12-21
- Command: `cd backend && npm test`; `cd infra && terraform test`
- Failing tests (and why): 22 failed against typed stubs: 19 of the AI route tests (the route answered nothing, so calls fell through to 404), `the query string is kept apart from the path`, `optionalParameter`, and `a streamed body is written piece by piece`. Five passed already and say nothing yet: the three "unknown method, path or provider → 404" cases (the old fall-through), and `no body, key or token appears in any log line` (nothing was forwarded or logged). `tsc` also failed: the entry point lacked the new keys and allowlist. Terraform: `proxy_may_read_ai_keys_and_gets_the_model_allowlist` failed (no policy, output or variable), and the two runs after it were skipped.

## 3. Green (implementation, all tests passing)

- Date: 2026-12-21
- Result: backend 172 passed, 0 failed (16 files; the AI tests passed 3 runs in a row against a real local HTTP server); `tsc` clean. Terraform: `fmt -check` clean, `validate` passes, `terraform test` 22 passed (`infra`), 7 passed (`infra/bootstrap`). Secret scan: none.
- Added after green, with no code change needed: `a provider that doesn't answer in time gets 502, logged with reason timeout` (an edge case from the plan).
- Refactor done: `createProxyRoute` tries a list of routes (login, AI), like the admin side; `ai.response` levels follow docs/LOGGING.md (ERROR for 5xx).

## 4. What actually changed

| File | Planned? | Note |
| --- | --- | --- |
| `backend/src/proxy/ai.ts`, `routes.ts`, `handler.ts` | yes | |
| `backend/src/shared/http.ts`, `stream.ts`, `log.ts` | yes | |
| `backend/src/shared/params.ts` | no | `optionalParameter`: a key never saved reads as undefined (→ 503) |
| `backend/test/helpers.ts`, `test/proxy/fixtures.ts`, `test/proxy/ai.test.ts`, `test/shared/{http,stream,params}.test.ts` | yes | |
| `backend/test/proxy/authorize.test.ts` | no | The request type gained `query` |
| `infra/main.tf`, `variables.tf`, `terraform.tfvars.example`, `modules/lambda/{main,variables,outputs}.tf`, `tests/admin.tftest.hcl` | yes | |
| `docs/ARCHITECTURE.md`, `LOGGING.md`, `DEPLOYMENT.md` | yes | |

## 5. Acceptance criteria

| # | Criterion (short) | Proven by |
| --- | --- | --- |
| 1 | Gemini stream arrives in pieces | test `a Gemini streaming reply arrives in pieces as Gemini sends it` (the first piece is read before the stub sends the second); `a streamed body is written piece by piece…` |
| 2 | Claude and OpenAI reach the provider with the right key header | test `… gets the body unchanged with its own key header and never the tester's token` (3 providers) |
| 3 | Model not allowed or unknown path: 404, nothing sent | test `… answers 404` (5 cases) |
| 4 | No or bad token: 401, nothing sent | test `no token or a bad token answers 401, a disabled tester 403` |
| 5 | Provider error: same status | test `a provider 429/500 reaches the app with the same status and body` |
| 6 | No key: 503, nothing sent | test `no key saved for the provider answers 503` |
| 7 | No body, key or token in the logs | test `no body, key or token appears in any log line` |
| 8 | `ai.request`/`ai.response` with the fields; `ai.refused`; `ai.stream_aborted` | tests `ai.request and ai.response share the request ID…`, `a refusal logs ai.refused with its reason`, `a stream the app stops reading…`, `a stream the provider breaks…` |

Checked after the first deploy (BE-10, owner's go-ahead): one short Gemini call through the proxy with `curl`.

## 6. Notes for later stories

- **BE-07:** the limit check goes in `aiRoute` after the model check and before the key read (docs/SEQUENCES.md §8): 429 `{error: "limit_reached", reason: "daily" | "monthly"}` and `ai.refused` with `daily_limit` or `monthly_limit`. Refused calls (401, 403, 404, 413) don't count.
- **App BE-09:** the app's base addresses become `<ai_proxy_url>/ai/gemini`, `/ai/claude`, `/ai/openai`; the paths after them are the providers' own.
