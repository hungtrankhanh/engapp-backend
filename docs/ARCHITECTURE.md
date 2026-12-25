# Architecture

The EngApp backend lets a few testers (and the owner) use online AI in the EngApp iPhone and iPad app without holding a provider key. The owner creates each tester's username and password in a web admin page; the app sends its AI calls here, and the backend adds the provider key and forwards them to Gemini, Claude or OpenAI. Keys never leave AWS.

- Status: designed 2026-12-21; built story by story ([stories/BACKLOG.md](../stories/BACKLOG.md)).
- Scope: testers only. No App Store release, no iCloud sync. A public release would add Sign in with Apple (app story QA-08).
- Flows step by step: [SEQUENCES.md](SEQUENCES.md). Deploying and running it: [DEPLOYMENT.md](DEPLOYMENT.md). Logs and investigating problems: [LOGGING.md](LOGGING.md). The code file by file: [CODE-GUIDE.md](CODE-GUIDE.md), and the workflows through it: [CODE-SEQUENCES.md](CODE-SEQUENCES.md).

## 1. The basics (glossary)

| Term | What it is here |
| --- | --- |
| **Lambda** | A function AWS runs on demand. No server to look after; you pay per call and per millisecond it runs. |
| **Function URL** | A fixed HTTPS address that runs a Lambda, like `https://abc123.lambda-url.ap-southeast-1.on.aws/`. It can stream a reply piece by piece. |
| **DynamoDB** | A key-value database. Stores testers and their usage counts. Pay per read and write. |
| **Parameter Store** | Part of AWS Systems Manager. Stores the AI keys and the token-signing key encrypted (SecureString). Free at this size. |
| **Cognito** | AWS sign-in service. Here only the owner signs in, with a password and a one-time code (MFA), to use the admin page. |
| **IAM role** | The list of things one Lambda is allowed to do in AWS. Each gets only what it needs. |
| **Terraform** | Code that describes the AWS resources. `terraform apply` creates or changes them to match the code. Nothing is clicked in the AWS console. |
| **Terraform state** | Terraform's record of what it created, kept in a private S3 bucket so every run sees the same picture, even from another computer. |
| **Tester token** | A signed pass the app gets after sign-in. It proves who the tester is for 24 hours, so the password isn't sent with every request. |
| **SSE** | Server-sent events: how the AI providers stream a reply in small pieces. The proxy passes them through as they arrive. |

## 2. System overview

```mermaid
flowchart LR
    subgraph Devices
        App["EngApp on iPhone / iPad<br/>(tester)"]
        Browser["Owner's browser<br/>(admin page)"]
    end

    subgraph AWS["AWS account (one environment, ap-southeast-1)"]
        ProxyURL["Function URL<br/>ai-proxy (streaming)"]
        Proxy["Lambda ai-proxy"]
        AdminURL["Function URL<br/>admin"]
        Admin["Lambda admin"]
        Cognito["Cognito user pool<br/>owner only, MFA"]
        DDB[("DynamoDB<br/>engapp-testers")]
        SSM[("Parameter Store<br/>/engapp/keys/*<br/>/engapp/token-signing-key")]
        Logs["CloudWatch Logs<br/>JSON, 30 days, no chat text"]
    end

    subgraph AI["AI providers"]
        Gemini["Gemini API"]
        Claude["Anthropic API"]
        OpenAI["OpenAI API"]
    end

    App -- "sign in, then AI calls with token" --> ProxyURL --> Proxy
    Proxy -- "check tester, count usage" --> DDB
    Proxy -- "read keys (cached 5 min)" --> SSM
    Proxy -- "forward with the key" --> Gemini & Claude & OpenAI

    Browser -- "sign in" --> Cognito
    Browser -- "page and admin actions with Cognito token" --> AdminURL --> Admin
    Admin -- "create, disable, reset testers" --> DDB
    Admin -- "write AI keys (never read back)" --> SSM

    Proxy -.-> Logs
    Admin -.-> Logs
```

Two Lambdas on purpose: the public `ai-proxy` can only read keys and testers and update usage; only `admin` can create testers or change keys. A fault in the proxy can't change either.

## 3. Components

| Component | AWS resource | Settings |
| --- | --- | --- |
| `ai-proxy` | Lambda + Function URL (`RESPONSE_STREAM`, auth `NONE`, the code checks tokens) | nodejs24.x, arm64, 256 MB, timeout 60 s, optional reserved concurrency (`ai_proxy_reserved_concurrency`) |
| `admin` | Lambda + Function URL (`RESPONSE_STREAM`, auth `NONE`, the code checks Cognito tokens) | nodejs24.x, arm64, 256 MB, timeout 10 s |
| Admin sign-in | Cognito user pool, managed login, app client (code flow with PKCE) | No self sign-up, MFA required (authenticator app), one user |
| Testers and usage | DynamoDB table `engapp-testers` | On-demand, TTL on usage items, point-in-time recovery off (no valuable history) |
| Keys | Parameter Store SecureString `/engapp/keys/{gemini,claude,openai}`, `/engapp/token-signing-key` | Standard tier, AWS-managed KMS key |
| Logs | CloudWatch log group per Lambda, JSON format, saved Logs Insights queries | 30 days, level `INFO` (variable) |
| Terraform state | S3 bucket (from `infra/bootstrap/`) | Private, versioned, encrypted, lock file |
| Deploys | None: Terraform runs on the owner's Mac | The owner's AWS sign-in |

### Inside each Lambda

```mermaid
flowchart TB
    subgraph proxy["ai-proxy"]
        R1["router"] --> Login["auth/login"]
        R1 --> Fwd["ai/{provider}/..."]
        R1 --> Health["health"]
        Fwd --> Tok["token check"] --> Lim["limit check and count"] --> Allow["model allowlist"] --> Up["upstream call + SSE pass-through"]
    end
    subgraph admin["admin"]
        R2["router"] --> Page["GET / (admin.html)"]
        R2 --> Api["/api/* (Cognito token check)"]
        Api --> Testers["testers"]
        Api --> Keys["keys (write-only)"]
        Api --> Limits["limits"]
    end
    subgraph shared["shared"]
        Cfg["config from environment"]
        Cache["Parameter Store cache (5 min)"]
        Store["testers store (DynamoDB)"]
        Pw["password hashing (scrypt)"]
        Jwt["tester tokens (HMAC-SHA256)"]
        Log["log: JSON, request ID, field allowlist"]
    end
    proxy --> shared
    admin --> shared
```

### What each part may do (IAM, least privilege)

| Role | DynamoDB `engapp-testers` | Parameter Store | Other |
| --- | --- | --- | --- |
| `ai-proxy` | `GetItem`, `UpdateItem` | `GetParameter` on `/engapp/keys/*`; `GetParameter` and `PutParameter` on `/engapp/token-signing-key` (it creates the key on first use) | Its own log group |
| `admin` | `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query`, `Scan` | `PutParameter` and `DescribeParameters` on `/engapp/keys/*` (no `GetParameter`); `GetParameter` on `/engapp/admin/config` | Its own log group |

## 4. API

### `ai-proxy`

| Method and path | Auth | Does |
| --- | --- | --- |
| `GET /health` | none | `ok` |
| `POST /auth/login` | none (username and password in the JSON body) | `{token, expiresAt}`; 401 wrong username or password; 403 disabled; 423 locked |
| `POST /ai/gemini/v1beta/models/{model}:generateContent` | Bearer token | Forwards to Gemini with `x-goog-api-key` |
| `POST /ai/gemini/v1beta/models/{model}:streamGenerateContent?alt=sse` | Bearer token | Same, streamed |
| `POST /ai/claude/v1/messages` | Bearer token | Forwards to Anthropic with `x-api-key` and `anthropic-version` |
| `POST /ai/openai/v1/responses` | Bearer token | Forwards to OpenAI with `Authorization: Bearer <key>` |

Every response carries `x-request-id` (the app's own if it sent one); it is the key to the logs. Errors are JSON `{error, reason?, requestId}`: 400 `bad_request` (for Claude and OpenAI, a body without `model`), 401 `unauthorized` with `reason` `no_token`, `bad_token`, `expired` or `revoked`, 403 `disabled`, 404 `not_found` (unknown path; `reason: model_not_allowed` for a model not on the allowlist), 409 `provider_not_allowed` (the owner hasn't ticked that AI for the tester), 413 `too_large` (body over 6 MB), 429 limit reached (`reason`: `daily` or `monthly`), 502 `upstream_unreachable` (no answer within 55 s or no connection), 503 `no_key` (no key saved for that provider). A provider's own status, content type, `retry-after` and body are passed through unchanged, streamed as they arrive; Gemini's `key=` query parameter is dropped and only the server's key is sent.

Every answer after the token check carries `x-engapp-ai`: the AIs the tester may use now, ticked and with a saved key, first choice first (`gemini,claude`; empty when there is none). The app follows it. A 429 for the tester's own limit also carries `x-engapp-limit` (`daily` or `monthly`); a provider's 429 doesn't.

The request body goes to the provider unchanged; only the auth header changes. The one exception: when the owner chose a model for that AI in the admin page, it replaces the one the app asked for (in Gemini's path, or in the body's `model`). The app's providers therefore keep their request code (only the base address and auth header change). Models are checked against an allowlist (Terraform variable `allowed_models`) taken from the app's `ModelCatalog`.

### `admin`

All `/api` calls need `Authorization: Bearer <Cognito access token>`.

| Method and path | Does |
| --- | --- |
| `GET /` | The admin page: one HTML file with inline CSS and JavaScript |
| `GET /api/me` | The signed-in admin's email |
| `GET /api/testers` | Testers: name, status, created, last used, requests today and this month, limits |
| `POST /api/testers` `{username}` | Create; returns `{username, password}` once |
| `POST /api/testers/{name}/disable`, `/enable` | Turn a tester off or on |
| `POST /api/testers/{name}/reset-password` | New password, returned once |
| `PUT /api/testers/{name}/limits` `{daily, monthly}` | Per-tester limits |
| `PUT /api/testers/{name}/providers` `{providers}` | The AIs the tester may use: any of `gemini`, `claude`, `openai` |
| `DELETE /api/testers/{name}` | Delete the tester and their usage |
| `GET /api/keys` | For each provider: set or not set, and when it was last changed (never the value) |
| `PUT /api/keys/{provider}` `{key}` | Save a Gemini, Claude or OpenAI key |
| `GET /api/models` | For each provider: the allowed models and the chosen one (`null` is Automatic) |
| `PUT /api/models/{provider}` `{model}` | Choose the model for every tester and task, or `null` for Automatic |

## 5. Data model

One DynamoDB table, `engapp-testers`, partition key `pk`, sort key `sk`.

| pk | sk | Attributes |
| --- | --- | --- |
| `TESTER#lan` | `PROFILE` | `passwordHash` (scrypt with salt and parameters), `status` (`active`, `disabled`), `dailyLimit`, `monthlyLimit` (absent = defaults), `providers` (absent = Gemini only), `failedSignIns`, `lockedUntil`, `tokenVersion`, `createdAt`, `lastUsedAt` |
| `TESTER#lan` | `DAY#2026-12-21` | `requests`; `expiresAt` 40 days later (TTL) |
| `TESTER#lan` | `MONTH#2026-12` | `requests`; `expiresAt` 400 days later (TTL) |
| `SETTINGS` | `MODELS` | `gemini`, `claude`, `openai`: the chosen model; absent = Automatic |

- Usernames: 3–32 characters, lower-case letters, digits, `-` and `_`.
- Days and months are UTC.
- `tokenVersion` goes up on a password reset, so older tokens stop working at once.
- Default limits: 300 requests a day, 3,000 a month (Terraform variables `default_daily_limit`, `default_monthly_limit`); a tester's own `dailyLimit`, `monthlyLimit` win. A limit of 0 pauses a tester without disabling them.
- Counting: one transaction adds 1 to `DAY#` and `MONTH#` only while each is under its limit, and sets `lastUsedAt`; all or nothing, so two calls at the last free slot can't both pass. It runs last, after the token, model and key checks, so a refused call never uses quota. Over a limit: 429 `{error: "limit_reached", reason: "daily" | "monthly"}`.

### Tester token

`base64url(payload).base64url(HMAC-SHA256(signing key, payload))`, payload `{sub: username, ver: tokenVersion, iat, exp}`, 24 hours. Built with Node's `crypto`; no package. The proxy checks the signature (constant time), expiry, `ver` and that the tester is still active. Refusals: 401 `no_token`, `bad_token`, `expired`, `revoked` (password reset or tester deleted); 403 `disabled`.

## 6. Security

- **Keys:** only in Parameter Store (SecureString). Never in the app, this repository, Terraform state, logs or a response. Terraform does not manage the key parameters (it would read their values into state); the admin Lambda creates each one on its first save, and Terraform only grants access to the `/engapp/keys/*` path. The admin role can write keys but not read them.
- **Token-signing key:** 32 random bytes the `ai-proxy` creates in Parameter Store on first use (without overwrite, so two cold starts agree), so its value is never in Terraform state. Deleting the parameter rotates it and signs every tester out.
- **Tester passwords:** 20 random characters from the admin page, stored only as scrypt hashes, compared in constant time. Five wrong in a row lock the tester for 15 minutes. Wrong username and wrong password give the same answer.
- **Admin:** Cognito (Lite tier, classic hosted sign-in page), MFA required (authenticator app), no self sign-up, one user whose username is `admin_email`. The page uses the code flow with PKCE and keeps the 1-hour access token in `sessionStorage` only. Every admin API call checks the token's signature, issuer, app client, `token_use` and expiry (`aws-jwt-verify`). The page is served with a strict Content-Security-Policy (per-response nonce, no framing), `no-store` and `no-referrer`.
- **Transport:** Function URLs are HTTPS only. The admin page and its API share one address, so no CORS is opened.
- **Blast radius:** least-privilege roles per Lambda; only allowlisted models; reserved concurrency on `ai-proxy`; per-tester limits.
- **Deploys:** from the owner's Mac with their own short-lived AWS sign-in. GitHub has no access to AWS, and no AWS access keys are stored in this repository or in GitHub.
- **Logs:** structured JSON with a request ID per call and an admin audit trail ([LOGGING.md](LOGGING.md)). An allowlist of fields: never request or reply bodies, passwords, tokens or keys. Kept 30 days.
- **Privacy:** no chat text is stored. The proxy carries only what the app already sends to a provider; the app's Hybrid mode still never sends audio.

## 7. Cost (a few testers)

| Part | Monthly |
| --- | --- |
| Lambda (arm64, 256 MB; a 30 s streamed reply ≈ $0.0001; 400,000 GB-s free each month) | about $0 |
| Function URLs | $0 (billed as Lambda) |
| DynamoDB on-demand | about $0 |
| Parameter Store, standard SecureString | $0 |
| Cognito Lite, one user | $0 |
| S3 Terraform state | under $0.01 |
| CloudWatch Logs, 30 days (within the free 5 GB a month) | about $0 |
| **AWS total** | **about $0** |

The AI providers' charges are the real cost; the per-tester limits cap them. No budget alarm for now (owner's choice, 2026-12-21).

## 8. Repository layout

```
backend/
  src/
    proxy/        handler, login, forward, limits
    admin/        handler, testers, keys, limits, admin.html
    shared/       config, params cache, testers store, password, token, log, http helpers
  test/           Vitest, mirrors src/
  package.json, tsconfig.json, vitest.config.ts, build.mjs (esbuild → dist/)
infra/
  bootstrap/      state bucket (applied once by the owner)
  *.tf            versions, providers, variables, dynamodb, parameters, iam, lambdas, function URLs, cognito, logs, outputs
  terraform.tfvars.example
.github/workflows/
  ci.yml          pull requests: npm test, build, terraform fmt/validate/test
docs/             ARCHITECTURE.md (this), SEQUENCES.md, DEPLOYMENT.md, LOGGING.md, CODE-GUIDE.md, CODE-SEQUENCES.md
stories/          backlog and one file per story
plans/            one plan per story and PROGRESS.md
```

## 9. Tools and packages (approved 2026-12-21)

| Kind | Name | Why |
| --- | --- | --- |
| Infrastructure | Terraform 1.11+; providers `hashicorp/aws`, `hashicorp/archive` | Everything as code; no secret is ever a Terraform value |
| Runtime | Node.js 24 LTS (`nodejs24.x`, arm64), TypeScript | Native Function URL response streaming |
| Packages | `@aws-sdk/client-ssm`, `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`, `aws-jwt-verify` | AWS's own SDK and Cognito token checker |
| Dev packages | `typescript`, `esbuild`, `vitest`, `aws-sdk-client-mock`, `@types/node`, `@types/aws-lambda` | Build and tests |

Anything else needs the owner's approval first.

## 10. Decisions log

| Date | Decision |
| --- | --- |
| 2026-12-21 | AI calls go through a proxy; keys never go to the app (a downloaded key can be copied and can't be taken back). |
| 2026-12-21 | Lambda with Function URLs instead of API Gateway: cheaper and supports streaming. |
| 2026-12-21 | Parameter Store instead of Secrets Manager: same encryption and access control for free; rotation isn't possible for provider keys anyway. |
| 2026-12-21 | Testers get a username and password from the owner (admin page); the app signs in once at `/auth/login` and sends a 24-hour token with each AI call (owner confirmed over sending the password every call: faster replies, password sent once a day). Sign in with Apple only for a public release. |
| 2026-12-21 | Two Lambdas (`ai-proxy`, `admin`) with separate least-privilege roles; the admin page is served by the `admin` Lambda (HTTPS, no S3 or CloudFront needed for one small page). |
| 2026-12-21 | The owner signs in to the admin page with Cognito and MFA instead of a typed admin password. |
| 2026-12-21 | All infrastructure in Terraform, deployed by GitHub Actions through OIDC; one environment; nothing in the console. |
| 2026-12-21 | Own repository (`engapp-backend`) with its own docs, stories and plans; app-side stories stay in the EngApp repository. |
| 2026-12-21 | All three providers from the start; default limits 300 a day, 3,000 a month per tester. |
| 2026-12-21 | No budget alarm for now. |
| 2026-12-21 | Structured JSON logs with a request ID returned to the app, an allowlist of log fields, an admin audit trail, saved Logs Insights queries, 30 days' retention ([LOGGING.md](LOGGING.md)). |
| 2026-12-21 | BE-01: Lambda runtime Node.js 24 (`nodejs24.x`) instead of 22: Node 22 reaches end of life in April 2027, Node 24 is supported until April 2028. Same code; tests also run on Node 22. |
| 2026-12-21 | BE-01: two GitHub deploy roles. `engapp-github-plan` (pull requests, read-only, no state lock) and `engapp-github-apply` (`main` only, may change only `engapp-*` resources). Neither can read `/engapp/keys/*`. |
| 2026-12-21 | BE-01: the logger writes flat JSON lines to stdout and Lambda keeps the Text log format; Lambda's JSON format would nest our fields under `message`. |
| 2026-12-21 | BE-01: AI key parameters are created by the admin Lambda, not Terraform, so key values can never enter Terraform state (changes BE-04's scope). |
| 2026-12-21 | BE-02: the admin page's settings (pool ID, app client ID, sign-in domain; none secret) are a plain String parameter `/engapp/admin/config` that the admin Lambda reads and caches for 5 minutes. The app client needs the Lambda's URL, so passing its ID as an environment variable would be a Terraform dependency loop. |
| 2026-12-21 | BE-02: Cognito Lite tier with the classic hosted sign-in page ($0 for one admin); the admin's username is the admin email, so the access token names the admin without an extra call. |
| 2026-12-21 | BE-03: the testers table has point-in-time recovery (a few cents a month at this size) and deletion protection; tester passwords are 20 characters without look-alike letters, scrypt N=16384, r=8, p=1. |
| 2026-12-21 | BE-03: each Lambda bundle starts with a real `require` (esbuild banner), because the AWS SDK is CommonJS; a test loads every built bundle in a plain Node process so a bundle that can't start fails before deploy. |
| 2026-12-21 | BE-05: the `ai-proxy` creates `/engapp/token-signing-key` itself on first use instead of Terraform writing it with write-only arguments: Terraform would still refresh the parameter on every plan, putting it within reach of the pull-request plan role. Both deploy roles are denied reading it. Login checks the password before saying a tester is disabled, so a 403 never reveals a disabled username to a guesser. |
| 2026-12-21 | BE-06: every AI reply, streamed or not, is relayed piece by piece from `fetch` into the Function URL response stream (one code path; `firstByteMs` measured on the first piece). Reserved concurrency is optional and off by default: new AWS accounts have a total of 10, and AWS refuses any reservation that leaves fewer than 10 unreserved, so a default would break the first deploy. The per-tester limits (BE-07) are the cost guard; set `ai_proxy_reserved_concurrency` once the account limit is raised. |
| 2026-12-21 | BE-07: usage is counted in one DynamoDB transaction (day, month, `lastUsedAt`), retried up to 3 times on a transaction conflict, and only after every other check, so a missing key or a refused model never costs a tester quota. The admin list reads today's and this month's counts in the same scan as the profiles. |
| 2026-12-25 | Deploys run only from the owner's Mac (owner's choice). Removed the GitHub OIDC provider, both `engapp-github-*` roles and `deploy.yml`, before anything was deployed; GitHub only runs the tests on pull requests. Replaces the 2026-12-21 decisions on GitHub deploys; git history has the code if automatic deploys are wanted later. |
| 2026-12-25 | Every Function URL streams (`RESPONSE_STREAM`, fixed in `modules/lambda`). The first deploy showed the admin page empty: both Lambdas answer through `streamifyResponse`, and AWS drops that body on a `BUFFERED` URL. |
| 2026-12-26 | BE-11: the owner's model choice is one item in the testers table, read on every AI call, so a change is live at once and no permission changes. A choice must be on `allowed_models`; one that leaves the list counts as Automatic. Claude's `fallbacks` and `anthropic-beta` are dropped when the model is replaced, because Haiku models don't offer them. |
| 2026-12-26 | BE-12: the owner ticks the AIs each tester may use; testers without a choice have Gemini only. The app learns its list from the `x-engapp-ai` header on every AI answer, so a change needs no new sign-in, polling or route. An unticked AI answers 409, not 403, because the app signs the tester out on a 403. The order is fixed: Gemini, Claude, ChatGPT. |
