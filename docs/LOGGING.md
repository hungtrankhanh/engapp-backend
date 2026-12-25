# Logging and investigating problems

Every request leaves a few structured log lines that answer: who, what, when, how long, and why it failed, without ever holding chat text or secrets. One **request ID** ties together the app, the backend and the AI provider's answer.

## 1. How a request is traced

```mermaid
sequenceDiagram
    participant App as EngApp
    participant Proxy as ai-proxy Lambda
    participant Logs as CloudWatch Logs
    participant Gemini

    App->>Proxy: AI call (header x-request-id: app-made ID, optional)
    Proxy->>Proxy: requestId = app's ID, or the Lambda request ID
    Proxy->>Logs: {event: "ai.request", requestId, tester, provider, model}
    Proxy->>Gemini: Forward
    Gemini-->>Proxy: Reply (status, provider request ID header)
    Proxy-->>App: Reply + header x-request-id
    Proxy->>Logs: {event: "ai.response", requestId, status, upstreamStatus, upstreamRequestId, durationMs, firstByteMs}
    Note over App: On an error the app logs the request ID<br/>and shows it under "Details" for support.
```

To investigate: take the request ID from the app (or a time and a tester name), search for it in CloudWatch Logs Insights, and read the few lines of that request. If the provider was at fault, its own request ID is in the log for their support.

## 2. Format

Each line is one flat JSON object that the shared logger (`backend/src/shared/log.ts`) writes straight to stdout; Logs Insights discovers its fields automatically. The function keeps Lambda's Text log format (`logging_config { log_format = "Text" }`), because Lambda's JSON format would nest our fields under `message`. Lambda's own `START`, `END` and `REPORT` lines (duration, memory) stay as plain text, three per request.

```json
{
  "timestamp": "2026-12-21T09:14:03.512Z",
  "level": "INFO",
  "service": "ai-proxy",
  "event": "ai.response",
  "requestId": "6f1c…",
  "tester": "lan",
  "provider": "gemini",
  "model": "gemini-3.8-flash",
  "stream": true,
  "status": 200,
  "upstreamStatus": 200,
  "upstreamRequestId": "…",
  "durationMs": 2310,
  "firstByteMs": 640,
  "coldStart": false
}
```

### Fields

| Field | When | Meaning |
| --- | --- | --- |
| `timestamp`, `level`, `service` | always | UTC time, `DEBUG`/`INFO`/`WARN`/`ERROR`, `ai-proxy` or `admin` |
| `event` | always | What happened (catalogue below) |
| `requestId` | always | Ties every line of one request; returned to the caller as `x-request-id` |
| `tester` | proxy, once known | Tester username (not secret; needed to investigate) |
| `admin` | admin | The signed-in admin's email |
| `method`, `path` | request lines | Path with the model, without query values other than `alt` |
| `provider`, `model`, `stream` | AI calls | Which AI and model, streamed or not |
| `status` | response lines | Status sent back to the app or browser |
| `upstreamStatus`, `upstreamRequestId` | AI calls | The provider's status and its own request ID |
| `durationMs`, `firstByteMs` | response lines | Total time; time until the first streamed piece |
| `providers` | `admin.providers_changed` | The AIs ticked for the tester |
| `reason` | refusals and errors | Short code: `bad_token`, `expired`, `revoked`, `disabled`, `locked`, `wrong_credentials`, `daily_limit`, `monthly_limit`, `provider_not_allowed`, `model_not_allowed`, `no_key`, `upstream_error`, `client_closed`, … |
| `error` | `ERROR` lines | Error name and message, and the stack trace (logs only, never in a response) |
| `coldStart` | first line of a cold start | `true` when the Lambda just started (explains slow first replies) |
| `target` | admin actions | The tester or provider acted on (`lan`, `gemini`) |
| `lockedUntil` | `login.locked` | When a locked tester may try again |
| `bytes` | `ai.stream_aborted` | How much of the reply reached the app before it stopped |

### Never logged

Request or reply bodies (chat text, photos), passwords, password hashes, tokens, AI keys, the `Authorization` header, full query strings, IP addresses beyond what Lambda logs itself. The logger only accepts the fields above (an allowlist), so a mistake can't add a body by accident; a test checks this.

## 3. Events

### ai-proxy

| Event | Level | Fields beyond the common ones |
| --- | --- | --- |
| `login.success` | INFO | `tester` |
| `login.failed` | WARN | `tester` (as typed), `reason`: `wrong_credentials`, `locked`, `disabled` |
| `login.locked` | WARN | `tester`, `lockedUntil` (the 5th wrong password in a row) |
| `ai.request` | INFO | `tester`, `provider`, `model`, `stream` |
| `ai.refused` | WARN | `reason`: `no_token`, `bad_token`, `expired`, `revoked`, `disabled`, `daily_limit`, `monthly_limit`, `provider_not_allowed`, `model_not_allowed`, `no_key` |
| `ai.response` | INFO (2xx), WARN (4xx), ERROR (5xx) | `status`, `upstreamStatus`, `upstreamRequestId`, `durationMs`, `firstByteMs`; for 502, `reason` `timeout` or `upstream_error` |
| `ai.stream_aborted` | WARN | `reason`: `client_closed`, `upstream_closed`, `timeout`; `bytes` sent so far |
| `params.refreshed` | DEBUG | Which parameter names were re-read (never values) |
| `unhandled` | ERROR | `error` with stack |

### Both Lambdas

| Event | Level | Fields beyond the common ones |
| --- | --- | --- |
| `http.response` | INFO (2xx/3xx), WARN (4xx), ERROR (5xx) | `method`, `path`, `status`, `durationMs`, `coldStart` (first request after a start) |

Every request ends with exactly one `http.response` line, written by the shared request handling (`backend/src/shared/http.ts`).

### admin (audit trail)

Every change an admin makes is logged at `INFO` with `admin` and `target`, so you can always see who changed what and when:

| Event | Target |
| --- | --- |
| `admin.tester_created`, `admin.tester_disabled`, `admin.tester_enabled`, `admin.password_reset`, `admin.tester_deleted` | tester |
| `admin.limits_changed` | tester, with the new daily and monthly limits |
| `admin.providers_changed` | tester, with the new `providers` (`none` when empty) |
| `admin.key_saved` | provider (never the key) |
| `admin.model_changed` | provider, with the new `model` (`automatic` for none) |
| `admin.denied` | `reason`: `no_token`, `bad_token`, `expired` (WARN) |

## 4. Levels and retention

| Setting | Value | Change it with |
| --- | --- | --- |
| Application log level | `INFO` | Terraform variable `log_level` (`DEBUG` while investigating, then back) |
| Lambda's own system lines (start, end, report) | Always written (Text format) | Not configurable in Text format; three short lines per request |
| Retention | **30 days** | Terraform variable `log_retention_days` |

30 days gives time to investigate a tester's report from last week. At a few testers it stays within the free 5 GB of log ingestion a month, so it costs about $0. `DEBUG` adds timings of each step and cache hits, still no bodies.

## 5. Finding things

Terraform saves these as **CloudWatch Logs Insights** queries (free), so they appear under Logs Insights > Saved queries:

| Saved query | Question it answers |
| --- | --- |
| `engapp/one-request` | Every line of one request ID |
| `engapp/errors-24h` | All `ERROR` lines in the last day, newest first |
| `engapp/tester-activity` | One tester's requests: time, provider, model, status, duration |
| `engapp/refusals` | Refused calls grouped by `reason` (limits, expired tokens, missing keys…) |
| `engapp/slow-replies` | Replies with `durationMs` over 20 s, by provider and model |
| `engapp/admin-audit` | Every admin change, newest first |
| `engapp/sign-in-failures` | Failed sign-ins and locks by tester |

Example (`engapp/one-request`):

```
fields @timestamp, level, event, tester, provider, model, status, upstreamStatus, reason, durationMs, error
| filter requestId = "6f1c…"
| sort @timestamp asc
```

From the Mac, without the console:

```
aws logs tail /aws/lambda/engapp-ai-proxy --follow --format short
aws logs tail /aws/lambda/engapp-ai-proxy --since 1h --filter-pattern '{ $.level = "ERROR" }'
```

## 6. In the app

- The app sends an `x-request-id` (a new UUID per call) and keeps the one the server returns.
- On a server error the app logs it with `Logger` (category `ai-server`, `.private` for anything about the learner) and shows it under the error's details, so a tester can send you the ID.
