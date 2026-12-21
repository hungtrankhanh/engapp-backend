# Code guide

What every file and function in this repository does, and how they fit together. Read it with the code open. The step-by-step flows through these functions are drawn in [CODE-SEQUENCES.md](CODE-SEQUENCES.md); the design behind them is in [ARCHITECTURE.md](ARCHITECTURE.md).

Contents:

1. [The big picture](#1-the-big-picture)
2. [How one request travels](#2-how-one-request-travels)
3. [Shared code: `backend/src/shared/`](#3-shared-code-backendsrcshared)
4. [The ai-proxy Lambda: `backend/src/proxy/`](#4-the-ai-proxy-lambda-backendsrcproxy)
5. [The admin Lambda: `backend/src/admin/`](#5-the-admin-lambda-backendsrcadmin)
6. [Build and project files: `backend/`](#6-build-and-project-files-backend)
7. [Tests: `backend/test/`](#7-tests-backendtest)
8. [Infrastructure: `infra/`](#8-infrastructure-infra)
9. [One-time setup: `infra/bootstrap/`](#9-one-time-setup-infrabootstrap)
10. [GitHub Actions: `.github/`](#10-github-actions-github)
11. [Scripts: `scripts/`](#11-scripts-scripts)
12. [Where to change what](#12-where-to-change-what)

## 1. The big picture

There are two Lambdas, each with its own public HTTPS address (a Function URL):

- **ai-proxy** (`backend/src/proxy/`): what the iPhone app talks to. It signs testers in (`POST /auth/login`), then forwards their AI calls to Gemini, Claude or OpenAI with the server's own key, counting each call against the tester's limits.
- **admin** (`backend/src/admin/`): what the owner's browser talks to. It serves the admin page (`GET /`) and the API behind it (`/api/...`): testers, limits and AI keys. Only the owner, signed in with Cognito and an authenticator app, can use the API.

Both are built from small TypeScript files. Code used by both lives in `backend/src/shared/`. Each Lambda has a `handler.ts` (the entry point AWS calls), a `routes.ts` (which path goes where) and one file per feature.

```mermaid
flowchart LR
    subgraph proxy["ai-proxy Lambda"]
        PH["proxy/handler.ts"] --> PR["proxy/routes.ts"]
        PR --> PL["proxy/login.ts"]
        PR --> PA["proxy/ai.ts"]
        PA --> PZ["proxy/authorize.ts"]
    end
    subgraph admin["admin Lambda"]
        AH["admin/handler.ts"] --> AR["admin/routes.ts"]
        AR --> AU["admin/auth.ts"]
        AR --> AT["admin/testers.ts"]
        AR --> AK["admin/keys.ts"]
        AR --> AP["admin/page.html"]
    end
    subgraph shared["shared/"]
        ST["stream.ts"]
        HT["http.ts"]
        LG["log.ts"]
        PM["params.ts"]
        TS["testers.ts"]
        TK["tokens.ts"]
        PW["passwords.ts"]
        LM["limits.ts"]
        PV["providers.ts"]
    end
    PH --> ST & HT & PM & TS & TK & LM & PV
    AH --> ST & HT & PM & TS & LM
    HT --> LG
    PL --> PW & TK & TS
    PZ --> TK & TS
    PA --> LM & PV
    AT --> PW & LM & TS
    AK --> PV
    TS --> LM
```

Design rules that explain most of the code:

- **Routes are plain functions.** A route takes an `HttpRequest` and a `Logger` and returns an `HttpResponse`. Nothing in a route knows about Lambda, so tests call routes directly.
- **Dependencies are passed in.** Each route receives what it needs (`testers`, `keys`, `signingKey`, `now`…) as an object. `handler.ts` passes the real ones (DynamoDB, Parameter Store, the clock); tests pass in-memory ones.
- **A route that doesn't serve a path returns `undefined`**, so `routes.ts` can try the next one. Only `routes.ts` answers 404.
- **Every log line goes through `shared/log.ts`**, which writes only allowlisted fields. That is why a password, token, key or chat text can't reach the logs by mistake.

## 2. How one request travels

Every request, in either Lambda, goes through the same five layers:

| Layer | File and function | What it does |
| --- | --- | --- |
| 1. AWS | the Function URL | Receives HTTPS, calls the Lambda with an event. |
| 2. Entry | `stream.ts` `lambdaHandler` | Turns the event into an `HttpRequest` (`fromFunctionUrlEvent`), runs the served route, writes status, headers, body and any stream back to AWS. |
| 3. Serve | `http.ts` `serve` | Makes the logger for this request ID, runs the route, turns a crash into a 500, logs one `http.response` line, adds the `x-request-id` header. |
| 4. Route | `proxy/routes.ts` or `admin/routes.ts` | Picks the feature by method and path. |
| 5. Feature | `login.ts`, `ai.ts`, `testers.ts`, `keys.ts`… | Does the work with its dependencies, and logs its own events. |

The request ID is the thread through all of it: the app (or the admin page) may send `x-request-id`; `fromFunctionUrlEvent` keeps it if it is safe, otherwise uses Lambda's own ID; every log line of the request carries it; the response returns it.

## 3. Shared code: `backend/src/shared/`

### `http.ts`: requests, responses and the serve wrapper

The types every route uses, and the wrapper every Lambda uses.

| Name | Kind | What it does |
| --- | --- | --- |
| `HttpRequest` | interface | What a route sees: `method`, `path`, `query` (without `?`), `headers` (lower-case names), `body` (text), `requestId`. |
| `HttpResponse` | interface | What a route returns: `status`, `headers`, `body`, and optionally `stream`, pieces sent after `body` (the AI reply as it arrives). |
| `Route` | type | `(request, log) => HttpResponse`, sync or async. |
| `FunctionUrlEvent` | interface | The parts of AWS's Function URL event the code reads. |
| `safeRequestId` | constant | `^[A-Za-z0-9-]{8,64}$`. A caller's ID is kept only if it matches, so it can't inject text into a log line. |
| `fromFunctionUrlEvent(event, lambdaRequestId)` | function | Builds the `HttpRequest`: decodes a base64 body, copies method, path, query and headers, and picks the request ID (the caller's if safe, else Lambda's). |
| `jsonBody(request)` | function | The body parsed as JSON, or `undefined` when it is missing or not JSON. Routes then check its fields. |
| `text(status, body)` | function | A plain-text response. Used by `/health`. |
| `json(status, body)` | function | A JSON response. Every API answer and refusal uses it. |
| `serve(service, route, { level, write })` | function | Wraps a route: creates the request's `Logger`; runs the route; on a thrown error logs `unhandled` and answers `500 {error: "internal", requestId}`; logs `http.response` with method, path, status, duration and `coldStart` (true only for the container's first request); adds `x-request-id` to the response. |
| `coldStart` | module variable | True until the container has served one request. |

### `stream.ts`: the bridge to Lambda response streaming

| Name | Kind | What it does |
| --- | --- | --- |
| `LambdaStreaming` | interface | The shape of the `awslambda` global the Node.js Lambda runtime provides (`streamifyResponse`, `HttpResponseStream.from`). |
| `lambdaHandler(serve)` | function | Returns the function AWS calls. For each event it converts the event (`fromFunctionUrlEvent`), awaits the served response, opens the response stream with status and headers, writes `body`, then copies each piece of `stream`, waiting for `drain` when the network is slower than the provider. If the app hangs up (`out.destroyed`) it stops reading, which ends the provider call too. It always calls `out.end()`. Throws at load time outside Lambda, where `awslambda` doesn't exist. |

Both Lambdas use it. The admin Lambda's Function URL is BUFFERED, so AWS collects the whole answer; the code path is the same.

### `log.ts`: structured logs

| Name | Kind | What it does |
| --- | --- | --- |
| `Level`, `Fields`, `Write`, `Logger`, `LoggerOptions` | types | Log levels, the field object, the line writer, and the four-method logger. |
| `allowed` | constant | The only field names that may be written (docs/LOGGING.md §2): `tester`, `admin`, `method`, `path`, `provider`, `model`, `stream`, `status`, `upstreamStatus`, `upstreamRequestId`, `durationMs`, `firstByteMs`, `reason`, `error`, `coldStart`, `target`, `lockedUntil`, `bytes`. Any other field is dropped. |
| `rank` | constant | DEBUG 10, INFO 20, WARN 30, ERROR 40. |
| `levelFrom(value)` | function | Reads `LOG_LEVEL`; anything unknown means INFO. |
| `describe(value)` | function | Turns an `Error` into `{name, message, stack}` so it survives `JSON.stringify`. |
| `stdout` | function | The default writer: one line to standard output, which Lambda sends to CloudWatch. |
| `createLogger({service, requestId, level, write})` | function | Returns a `Logger`. Each call writes one JSON line: `timestamp`, `level`, `service`, `event`, `requestId`, then the allowed fields that aren't `undefined`. Lines below the minimum level are skipped. |

### `params.ts`: Parameter Store reads, with a 5-minute cache

| Name | Kind | What it does |
| --- | --- | --- |
| `ReadParameter` | type | `(name) => Promise<string>`. |
| `sharedClient` | module variable | One SSM client per container, made on first use. |
| `ssmReader(client?)` | function | Reads a parameter with decryption. Throws when it has no value; throws `ParameterNotFound` when it doesn't exist. |
| `cachedParameter(name, {read, ttlMs, now})` | function | Returns a getter that keeps the value for 5 minutes (`ttlMs` 300 000). Why a changed key is live within 5 minutes, without a Parameter Store call on every request. |
| `createIfMissing(make, client?)` | function | A `ReadParameter` that creates the parameter from `make()` the first time (SecureString, no overwrite). If two cold starts race, the loser gets `ParameterAlreadyExists` and reads the winner's value. Used for the token signing key, so its value never passes through Terraform. |
| `optionalParameter(get)` | function | The value, or `undefined` when the parameter was never created (an AI key not saved yet). Other errors still throw. |

### `testers.ts`: the DynamoDB table of testers and usage

| Name | Kind | What it does |
| --- | --- | --- |
| `TesterStatus` | type | `"active"` or `"disabled"`. |
| `TesterProfile` | interface | The PROFILE item: `username`, `passwordHash`, `status`, `tokenVersion`, `failedSignIns`, `createdAt`, and optional `lockedUntil`, `lastUsedAt`, `dailyLimit`, `monthlyLimit`. |
| `TesterSummary` | type | What the admin list may show: no hash, no sign-in counters; plus `requestsToday` and `requestsThisMonth`. |
| `CountResult` | type | `counted`, `daily` (daily limit reached), `monthly`, or `missing` (the tester was deleted). |
| `TesterStore` | interface | Every operation the routes need. Tests use an in-memory version (`memoryTesterStore` in `test/helpers.ts`). |
| `validUsername` | constant | `^[a-z0-9_-]{3,32}$`, checked by create, by the tester routes and before a login lookup. |
| `key(username)` | function | The profile's key: `pk = TESTER#<name>`, `sk = PROFILE`. |
| `isConditionFailure(error)`, `conditional(write)` | functions | Run a conditional write; return `false` instead of throwing when the condition failed (the tester is missing, or already exists). |
| `dynamoTesterStore(table, client?)` | function | The real store. Its methods: |
| ↳ `update(...)` | helper | An `UpdateCommand` with the condition "the profile exists". |
| ↳ `create` | method | `PutCommand` with `attribute_not_exists(pk)`: a new active tester with `tokenVersion` 1. False when the name is taken. |
| ↳ `list(now)` | method | One paged `Scan` for PROFILE items and today's and this month's counter items, joined in memory and sorted by name. |
| ↳ `setStatus` | method | Sets `status` (Disable, Enable). |
| ↳ `resetPassword` | method | New `passwordHash`, `failedSignIns` 0, removes `lockedUntil`, and adds 1 to `tokenVersion`, which ends every token signed before. |
| ↳ `delete` | method | `Query` every item of the tester (profile and counters), then `BatchWrite` deletes in 25s, retrying unprocessed items up to 5 times. False when the tester didn't exist. |
| ↳ `get` | method | `GetCommand` with a consistent read, so a change made a moment ago is seen. |
| ↳ `saveSignIn` | method | Saves `failedSignIns`, and sets or removes `lockedUntil`. |
| ↳ `countRequest(username, now, limits)` | method | One `TransactWrite` of three updates: today's counter +1 while under the daily limit, this month's +1 while under the monthly limit, and `lastUsedAt` on the profile (which must exist). All or nothing, so two calls at the last free slot can't both pass. Reads the cancellation reasons to say which limit stopped it; retries a `TransactionConflict` up to 3 times. A limit of 0 refuses without a write. |
| ↳ `setLimits` | method | Saves the tester's own `dailyLimit` and `monthlyLimit`. |

### `tokens.ts`: tester tokens

| Name | Kind | What it does |
| --- | --- | --- |
| `TokenClaims` | interface | `sub` (username), `ver` (the tester's `tokenVersion`), `iat` and `exp` (seconds). |
| `TokenCheck` | type | `{ok: true, claims}` or `{ok: false, reason: "bad_token" or "expired"}`. |
| `tokenLifetimeSeconds` | constant | 24 hours. |
| `newSigningKey()` | function | 32 random bytes, base64url. Called once ever, by `createIfMissing`. |
| `mac(payload, key)` | function | HMAC-SHA256 of the payload with the signing key. |
| `signToken(sub, ver, key, now)` | function | `base64url(JSON claims) + "." + base64url(mac)`, and its expiry time. |
| `isClaims(value)` | function | Checks the decoded claims have the right types. |
| `readToken(token, key, now)` | function | Splits the token, recomputes the MAC, compares it in constant time (and as text, because base64url decoding ignores stray characters), decodes the claims, then checks expiry. Never says why a signature is wrong: just `bad_token`. |

### `passwords.ts`: tester passwords

| Name | Kind | What it does |
| --- | --- | --- |
| `alphabet` | constant | Letters and digits without look-alikes (no I, O, l, 0, 1), so a password read aloud or retyped is easy to get right. |
| `cost` | constant | scrypt N 16384, r 8, p 1: about 16 MB and tens of milliseconds per check, which makes guessing slow. |
| `derive(password, salt, options)` | function | scrypt as a promise. |
| `newPassword()` | function | 20 random characters from `alphabet` (about 116 bits). |
| `hashPassword(password)` | function | A new 16-byte salt and the scrypt key, stored as `scrypt$N$r$p$salt$key`, so the parameters can change later without breaking old hashes. |
| `checkPassword(password, stored)` | function | Parses the stored hash, re-derives with its own parameters, compares in constant time. Any malformed hash means `false`, never a crash. |

### `limits.ts`: per-tester request limits

| Name | Kind | What it does |
| --- | --- | --- |
| `Limits` | interface | `daily` and `monthly` request counts. |
| `maxLimit` | constant | 1 000 000, the most a limit may be set to. |
| `periodKeys(now)` | function | The counter keys for now, always in UTC: `DAY#2026-12-22` and `MONTH#2026-12`, and their expiry times (40 days and 400 days), after which DynamoDB's TTL removes them. |
| `limitsFor(profile, defaults)` | function | The tester's own limits where set, else the Terraform defaults. |
| `isLimit(value)` | function | A whole number from 0 to `maxLimit`. |
| `parseLimits(body)` | function | `{daily, monthly}` from a request body, or `undefined` when invalid. |
| `defaultLimits(env)` | function | Reads `DEFAULT_DAILY_LIMIT` and `DEFAULT_MONTHLY_LIMIT` (300 and 3000 if missing). |

### `providers.ts`: the AI providers

| Name | Kind | What it does |
| --- | --- | --- |
| `providers` | constant | `["gemini", "claude", "openai"]`. |
| `Provider` | type | One of them. |
| `isProvider(name)` | function | Whether a path segment names one. |
| `keyParameter(provider)` | function | Where its key lives: `/engapp/keys/<provider>`. |

### `types.d.ts`

Tells TypeScript that importing a `.html` file gives a string. That is how `admin/routes.ts` imports `page.html`: esbuild's `text` loader (in `build.mjs`) and a Vitest plugin (in `vitest.config.ts`) both turn the file into a string.

## 4. The ai-proxy Lambda: `backend/src/proxy/`

### `handler.ts`: the entry point

Runs once when a container starts, then serves every request:

- `keyReaders`: a 5-minute `cachedParameter` for each provider's key.
- `allowedModels`: the `ALLOWED_MODELS` environment variable (JSON from Terraform's `allowed_models`).
- `route`: `createProxyRoute` with the real dependencies: `dynamoTesterStore(TESTERS_TABLE)`; `keys` that read through `optionalParameter`, so a missing key is `undefined`; `defaultLimits()`; and `signingKey`, a 5-minute cache over `createIfMissing(newSigningKey)`.
- `handler`: `lambdaHandler(serve("ai-proxy", route, {level: LOG_LEVEL}))`. This is the `index.handler` that Terraform names.

### `routes.ts`: which path goes where

| Name | What it does |
| --- | --- |
| `ProxyDeps` | Everything login and AI need together. |
| `createProxyRoute(deps)` | `GET /health` answers `ok`. Otherwise it tries `loginRoute`, then `aiRoute`; the first that returns a response wins. Anything else is `404 {error: "not_found", requestId}`. |

### `login.ts`: `POST /auth/login`

| Name | What it does |
| --- | --- |
| `LoginDeps` | `testers`, `signingKey`, and `now` (a clock tests can set). |
| `maxFailures`, `lockMinutes` | 5 wrong passwords in a row lock the tester for 15 minutes. |
| `dummyHash` | A hash of a fixed password, made once. An unknown username is still checked against it, so the answer takes as long as for a real tester and timing doesn't reveal which names exist. |
| `credentials(body)` | `{username, password}` if both are strings of sane length (1 to 64, 1 to 200), else `undefined`. |
| `loginRoute(deps)` | Returns the route. Not its path or method: `undefined`. Bad body: 400. Otherwise, in this order: (1) look up the tester if the name is valid; (2) locked and the lock not over: 423 with `retry-after`, logged `login.failed reason=locked`; (3) check the password (against `dummyHash` for an unknown name); wrong: count the failure (an expired lock starts the count over), lock at 5 with `login.locked`, and answer 401 `wrong_credentials` for both unknown name and wrong password; (4) disabled: 403, only after a right password, so a stranger can't learn the account is disabled; (5) success: clear old failures, sign a token with the tester's `tokenVersion`, log `login.success`, answer 200 `{token, expiresAt}` with `cache-control: no-store`. |

### `authorize.ts`: the token check before every AI call

| Name | What it does |
| --- | --- |
| `Authorization` | `{ok: true, tester}` or `{ok: false, status 401 or 403, reason}`. |
| `AuthorizeDeps` | `testers`, `signingKey`, `now`. |
| `authorizeTester(request, deps)` | No `Authorization: Bearer` header: 401 `no_token`. `readToken` fails: 401 `bad_token` or `expired`. Then it reads the tester's current profile: deleted, or its `tokenVersion` differs from the token's (password reset since): 401 `revoked`. Disabled: 403 `disabled`. Reading the profile on every call is what makes Disable and Reset password take effect at once, not when the token expires. |

### `ai.ts`: forwarding AI calls

| Name | What it does |
| --- | --- |
| `AiDeps` | The authorize dependencies plus `keys(provider)`, `allowedModels`, `defaultLimits`, and for tests `upstreams` (other base addresses) and `timeoutMs`. |
| `Call` | What a matched request is: `provider`, `upstreamPath` (path and query to send on), `model`, `stream`. |
| `maxBodyBytes` | 6 MB, the most Lambda accepts anyway. |
| `defaultAnthropicVersion` | Sent to Claude when the app doesn't send `anthropic-version`. |
| `providerTable` | For each provider: its base address and how its key is sent. Gemini `x-goog-api-key`; Claude `x-api-key` plus `anthropic-version` and any `anthropic-beta` from the app; OpenAI `authorization: Bearer`. |
| `geminiPath` | The only Gemini paths served: `/ai/gemini/v1beta/models/<model>:generateContent` or `:streamGenerateContent`. |
| `bodyField(body, field)` | One top-level field of the JSON body, or `undefined`. |
| `match(request)` | Which provider call this is, or `undefined` (so the router can answer 404). POST only. Gemini: the model and stream come from the path, and a `key=` query is dropped, so only the server's key is ever used. Claude (`/ai/claude/v1/messages`) and OpenAI (`/ai/openai/v1/responses`): the model and `stream` come from the body. |
| `aiRoute(deps)` | Returns the route. Checks run in this order, each refusal logged as `ai.refused` with its reason: token and tester (`authorizeTester`: 401 or 403); body over 6 MB: 413; no model: 400; model not in `allowedModels`: 404 `model_not_allowed`; no key saved: 503 `no_key`; then `countRequest`, last, so a refused call never uses quota: `missing` is 401 `revoked`, a limit is 429 `{error: "limit_reached", reason: "daily" or "monthly"}`. Then it logs `ai.request`, calls the provider with `fetch` (the app's body unchanged, the server's key, a 55-second timeout through an `AbortController`) and answers with the provider's own status and content type (and `retry-after` if the provider sent one). A provider that can't be reached or times out: 502 `upstream_unreachable`. |
| ↳ `relay()` | An async generator that reads the provider's body piece by piece and yields each piece to `lambdaHandler`. It notes the time of the first byte and the bytes sent. When it ends early (the app hung up, the provider broke off, the timeout), it aborts the provider call and logs `ai.stream_aborted` with the reason and bytes. It always logs `ai.response` at the end with status, the provider's request ID, duration and first-byte time; ERROR for 5xx, WARN for 4xx. |

## 5. The admin Lambda: `backend/src/admin/`

### `handler.ts`: the entry point

- `configText`: a 5-minute cache of `/engapp/admin/config`, which Terraform writes: the Cognito pool ID, app client ID, sign-in domain and region. None of it is secret.
- `config()`: that text parsed as `AdminConfig`.
- `handler`: `lambdaHandler(serve("admin", createRoute({config, testers: dynamoTesterStore(...), keys: ssmKeyStore(), defaults: defaultLimits()})))`.

### `routes.ts`: the page, and the guard in front of the API

| Name | What it does |
| --- | --- |
| `AdminDeps` | `config`, `testers`, `keys`, and for tests `verifier`, `nonce`, `defaults`, `now`. |
| `reusedVerifier()` | Keeps one Cognito verifier while the pool and client stay the same, so Cognito's public signing keys are fetched once per container. |
| `renderPage(config, nonce)` | The admin page: `page.html` with a fresh nonce in its script and style tags, and the client ID and domain put into its settings block (`<` escaped, so a value can't end the script tag). Strict headers: a Content Security Policy that runs only scripts and styles with that nonce and may talk only to itself and Cognito; `frame-ancestors 'none'` and `X-Frame-Options: DENY` (no embedding); `no-store`; no referrer; `nosniff`. |
| `createRoute(deps)` | `GET /` serves the page (other methods 404). Paths outside `/api` 404. Every `/api` call first passes `checkAdmin`; a refusal is 401, logged `admin.denied` with the reason. `GET /api/me` returns the admin's email. Then the tester routes, then the key routes; neither: 404. |

### `auth.ts`: checking the admin's Cognito sign-in

| Name | What it does |
| --- | --- |
| `AdminConfig` | `userPoolId`, `clientId`, `domain`, `region`. |
| `Verify`, `Denied` | A token checker returning the email; the refusal reasons `no_token`, `bad_token`, `expired`. |
| `cognitoVerify(config, jwks?)` | An `aws-jwt-verify` checker for access tokens of this pool and app client: signature, issuer, client, `token_use`, expiry. Tests pass their own `jwks`, so no network is needed. The email comes from the token's `username`, because the owner's Cognito username is their email. |
| `checkAdmin(request, verify)` | Reads `Authorization: Bearer <token>`. None: `no_token`. Verification fails: `expired` or `bad_token`. If Cognito itself can't be reached (`FetchError`) it rethrows, so `serve` answers 500: that's the server's fault, not the caller's. |

### `testers.ts`: managing testers

| Name | What it does |
| --- | --- |
| `TesterRouteOptions` | For tests: the password maker, the hasher, the clock, the default limits. |
| `AdminRoute` | `(request, log, admin) => response or undefined`; `admin` is the signed-in email, written in the audit lines. |
| `testerPath` | `/api/testers/<name>` with an optional `/disable`, `/enable`, `/reset-password` or `/limits`. |
| `testerRoutes(store, options)` | Returns the route. Each change writes an audit line with `admin` and `target`. |
| ↳ `GET /api/testers` | `{testers: store.list(now), defaults}`. |
| ↳ `POST /api/testers` | Checks the username, makes a password, stores only its hash; 201 `{username, password}`, the only time the password is ever sent; 409 if taken. Audit `admin.tester_created`. |
| ↳ `DELETE /api/testers/<name>` | Deletes the tester and their counters. Audit `admin.tester_deleted`. |
| ↳ `PUT /api/testers/<name>/limits` | `parseLimits`, then `setLimits`; 400 for invalid numbers. Audit `admin.limits_changed`. |
| ↳ `POST /api/testers/<name>/reset-password` | A new password, its hash saved, `tokenVersion` up (old tokens stop at once); the new password returned once. Audit `admin.password_reset`. |
| ↳ `POST /api/testers/<name>/disable` and `/enable` | Sets the status. Audit `admin.tester_disabled` or `admin.tester_enabled`. |

A name that fails `validUsername`, or a tester that doesn't exist, is 404.

### `keys.ts`: the AI keys

| Name | What it does |
| --- | --- |
| `KeyStatus` | `{provider, set, updatedAt?}`: never the key. |
| `KeyStore` | `save(provider, key)` and `status()`. |
| `ssmKeyStore(client?)` | The real store. `save` writes `/engapp/keys/<provider>` as a SecureString (overwrite). `status` pages through `DescribeParameters` for names starting `/engapp/keys/`, which returns names and change dates only, so it says set or not set without reading a value. The admin Lambda's role is denied every read of those parameters. |
| `keyPath` | `/api/keys/<provider>`. |
| `keyRoutes(store)` | `GET /api/keys`: the statuses. `PUT /api/keys/<provider>`: the key trimmed, 20 to 512 characters, no spaces or line breaks, else 400; saved; audit `admin.key_saved` with the provider (never the key). Unknown provider: 404. |

### `page.html`: the admin page (HTML, CSS and one script)

The markup has a signed-out section with Sign in, and a signed-in section with the create form, the "password shown only now" box, the testers table and the keys table. `__NONCE__` and `__CONFIG__` are filled in by `renderPage`. The script's functions:

| Function | What it does |
| --- | --- |
| `$(id)` | `document.getElementById`. |
| `show(state, email)` | Shows the signed-in or signed-out parts, and the email. |
| `base64url(bytes)` | Bytes to base64url text, for PKCE. |
| `signIn()` | Starts Cognito's code flow with PKCE: a random `verifier` and `state` (kept in `sessionStorage`), the SHA-256 `challenge`, then a redirect to Cognito's `/oauth2/authorize`. |
| `finishSignIn(params)` | Back from Cognito with `?code=…&state=…`: clears the address bar, checks `state`, exchanges the code and `verifier` at Cognito's `/oauth2/token`, keeps the `access_token` in `sessionStorage` (gone when the tab closes). |
| `api(path, options)` | Every API call: adds `Authorization: Bearer <access token>`. A 401 signs out; any other error shows the server's reason and its request ID. |
| `showSecret(username, password)` | Shows a new password once, with Copy and Done. |
| `cell`, `action`, `when`, `post` | Small helpers: a table cell; a button whose errors appear in the message line; a date or "never"; a POST call. |
| `limitsForm(name, daily, monthly)` | The per-row form that sends `PUT /api/testers/<name>/limits`, then reloads the table. |
| `loadTesters()` | `GET /api/testers`, then builds the table: name, status, created, last used, today and this month against the limits, the limits form, and Disable or Enable, Reset password (with a confirm) and Delete (with a confirm). |
| create form handler | `POST /api/testers` with the username, then `showSecret` and `loadTesters`. |
| `loadKeys()` | `GET /api/keys`, then one row per provider: set or not set, the last change, and a password field with Save that sends `PUT /api/keys/<provider>` and clears the field. |
| `signOut()` | Clears `sessionStorage` and goes to Cognito's `/logout`. |
| `start()` | On load: shows a cancelled sign-in, finishes a sign-in if `?code` is present, then calls `/api/me` and loads testers and keys; on any error shows signed out with the message. |

## 6. Build and project files: `backend/`

| File | Role |
| --- | --- |
| `package.json`, `package-lock.json` | The approved packages, pinned. Scripts: `npm test` (Vitest), `npm run typecheck` (`tsc --noEmit`), `npm run build`. |
| `tsconfig.json` | Strict TypeScript settings for `src` and `test`. |
| `build.mjs` | esbuild bundles `src/proxy/handler.ts` and `src/admin/handler.ts` into `dist/proxy/index.mjs` and `dist/admin/index.mjs`: one minified ES module each, for Node.js 24, with `.html` loaded as text and a banner that gives the AWS SDK a real `require`. Terraform zips those folders. |
| `vitest.config.ts` | Runs `test/**/*.test.ts` in Node, restores mocks after each test, and loads `.html` as text like the build does. |

## 7. Tests: `backend/test/`

Tests never reach AWS or a real AI provider. They use in-memory stores, `aws-sdk-client-mock` for the AWS SDK, a local HTTP server pretending to be the provider, and test-made Cognito tokens.

| File | What it proves |
| --- | --- |
| `helpers.ts` | Shared: `logSink()` keeps written log lines; `urlEvent(...)` makes a Function URL event; `memoryTesterStore()` is the in-memory `TesterStore`; `lambdaId`. |
| `proxy/fixtures.ts` | A proxy wired to in-memory testers, a fixed signing key and a settable clock (`proxyWith`), a stub AI provider that records what reaches it (`stubProvider`), `readAll` for streamed bodies, `fakeKeys`, and a test password. |
| `admin/tokens.ts` | Signs Cognito-shaped tokens with a key made for the test, and the matching `jwks` and `config`. |
| `shared/http.test.ts` | Request ID kept or replaced, base64 bodies, the 500 on a crash, the `http.response` line, the `x-request-id` header. |
| `shared/log.test.ts` | Flat JSON lines, levels, only allowlisted fields, errors described. |
| `shared/stream.test.ts` | Status, headers and body reach the response stream; streamed pieces follow the body in order, then the response ends. |
| `shared/params.test.ts` | The 5-minute cache; `createIfMissing` creates once, reads after a race; `optionalParameter`. |
| `shared/testers.test.ts` | Every DynamoDB command the store sends (with `aws-sdk-client-mock`), including the count transaction and its cancellation reasons. |
| `shared/tokens.test.ts`, `shared/passwords.test.ts`, `shared/limits.test.ts` | Signing and reading tokens (tampered, expired); hashing and checking; period keys and limit parsing. |
| `proxy/login.test.ts` | Success, wrong password, unknown name, lockout and unlock, disabled after a right password. |
| `proxy/authorize.test.ts` | No token, bad, expired, revoked by reset or delete, disabled. |
| `proxy/ai.test.ts` | Forwarding for each provider (path, key header, body unchanged, streaming), each refusal, upstream errors and timeouts, aborted streams, no secrets in logs. |
| `proxy/limits.test.ts` | Daily and monthly limits, the tester's own limits, refused calls not counted. |
| `proxy/routes.test.ts` | `GET /health` answers 200 `ok` as plain text. |
| `admin/routes.test.ts` | The page and its headers, the API guard (no, bad, expired tokens), `/api/me`. |
| `admin/testers.test.ts`, `admin/keys.test.ts`, `admin/keystore.test.ts` | Each tester and key route, their validation and audit lines; the SSM key store's commands. |
| `build.test.ts` | Builds the bundles and imports each one, so a bundling mistake fails here, not in AWS. |

`infra/tests/*.tftest.hcl` and `infra/bootstrap/tests/*.tftest.hcl` are Terraform's own tests: they plan with mocked AWS and check the settings (section 8).

## 8. Infrastructure: `infra/`

Terraform describes every AWS resource; nothing is made by hand. `terraform plan` shows what would change, `terraform apply` makes it so. GitHub Actions runs both (section 10).

| File | What it defines |
| --- | --- |
| `versions.tf` | The Terraform version and the providers (`aws`, `archive`, `random`), pinned. |
| `providers.tf` | The AWS provider for the region, allowed only in your account (`allowed_account_ids`), and default tags on everything. |
| `backend.tf` | Where Terraform keeps its state: the bootstrap's S3 bucket, encrypted, with S3-native locking so two deploys can't run at once. |
| `variables.tf` | The settings: `aws_account_id`, `aws_region`, `admin_email`, `cognito_domain_prefix`, `log_level`, `log_retention_days` (30), `allowed_models`, `ai_proxy_reserved_concurrency` (-1: none), `default_daily_limit` (300), `default_monthly_limit` (3000), each with checks on its value. |
| `terraform.tfvars.example` | A template with placeholders; your real `terraform.tfvars` is git-ignored. |
| `main.tf` | The ai-proxy: `module "ai_proxy"` (streaming URL, 60 s timeout, its environment) and its three permissions: `proxy_testers` (read and update testers), `proxy_signing_key` (read and create the signing key), `proxy_keys` (read the AI keys). |
| `admin.tf` | The admin side: `module "admin"` (buffered URL, 10 s timeout); the Cognito user pool (Lite tier, MFA required, only admins create users, 14-character passwords); you as its one user (Cognito emails a temporary password); the hosted sign-in domain; the app client (code flow, PKCE, no secret, 1-hour tokens, the admin URL as callback); the `/engapp/admin/config` parameter; and the admin role's permissions: read the config, manage testers, write AI keys and list their names, with every read of a key value denied. |
| `data.tf` | The DynamoDB table `engapp-testers`: on-demand billing, `pk` and `sk` keys, TTL on `expiresAt` (for the counters), point-in-time recovery, deletion protection. |
| `queries.tf` | The saved CloudWatch Logs Insights searches over both Lambdas' logs: one request, errors in 24 hours, a tester's activity, refusals, slow replies, the admin audit, sign-in failures. |
| `outputs.tf` | `ai_proxy_url` (for the app's `ModelCatalog.serverURL`) and `admin_url`. |
| `modules/lambda/` | One Lambda the same way every time. `main.tf`: zips the bundle (`archive_file`), a role Lambda can assume, permission to write its own logs only, a log group with the retention, the function (Node.js 24, arm64, `index.handler`, text log format because the code writes JSON itself, optional reserved concurrency), a public Function URL (auth NONE: the code checks tokens) and the two permissions a public URL needs. `variables.tf`: name, source folder, invoke mode, timeout, memory (256 MB), environment, log settings, reserved concurrency. `outputs.tf`: function name, URL, log group, role name, environment and reserved concurrency (the last two for tests). |
| `tests/main.tftest.hcl`, `tests/admin.tftest.hcl`, `tests/lambda.tftest.hcl` | Terraform tests with mocked AWS. `main`: the plan works with the defaults (7 saved queries) and bad values are refused. `admin`: no self sign-up and MFA required, the admin user and app client, each role's permissions (the admin may write keys but never read them; the proxy may read keys and get or create only the signing key), the table's settings, reserved concurrency, the model list and the default limits. `lambda`: arm64, 256 MB, Node.js 24 and a streamed public URL; 30-day logs with our level in text format; a role that may only write its own logs. |

## 9. One-time setup: `infra/bootstrap/`

Run once by you from your Mac, before any deploy, because the deploy itself needs these:

| File | What it defines |
| --- | --- |
| `main.tf` | The **state bucket** (private, owner-enforced, versioned, encrypted, HTTPS only by policy). **GitHub's OIDC identity provider**, so GitHub Actions can get short-lived AWS credentials without stored keys. Two roles: **plan**, trusted only for pull requests of your repository (read-only), and **apply**, trusted only for its `main` branch (read everything, change only `engapp-*` Lambdas, roles, logs and tables, Cognito, the `/engapp/admin/*` parameters, the saved queries and the state file; it can't change its own roles). Both are denied reading the AI keys and the signing key. |
| `variables.tf` | `aws_account_id`, `aws_region`, `github_repository`, `state_bucket_name`. |
| `outputs.tf` | `state_bucket`, `plan_role_arn`, `apply_role_arn`: the values you put into GitHub's repository variables. |
| `versions.tf`, `terraform.tfvars.example` | Pinned versions, and the template for your values. |
| `tests/bootstrap.tftest.hcl` | The bucket's protections, the roles' trust (which repository and branch) and their denies. |

## 10. GitHub Actions: `.github/`

| File | Role |
| --- | --- |
| `actions/build/action.yml` | The shared check, used by both workflows: Node 24, `npm ci`, typecheck, tests, build; Terraform 1.17.3 `fmt -check`, `validate` and `test` for `infra/` and `infra/bootstrap/`. Needs no AWS access. |
| `workflows/ci.yml` | On every pull request: the check; then, once your AWS variables are set, a Terraform plan with the read-only role (no state lock), written into the run's summary so you can see what a merge would change. |
| `workflows/deploy.yml` | On every merge to `main`: the check, then `terraform apply` with the apply role, then a call to `/health` on the new ai-proxy address. Skipped until the variables exist. |

## 11. Scripts: `scripts/`

| File | Role |
| --- | --- |
| `smoke.sh` | BE-10's go-live check against the deployed ai-proxy, run from your Mac: `/health` (and its `x-request-id` header); a wrong password refused (401); sign-in with a real tester (200), the token kept only in a temporary file; a model not on the allowlist refused (404); one tiny Gemini call, then the same streamed (server-sent events). Each check prints PASS or FAIL with its request ID, to look up with the `one-request` query. It asks for the password hidden and prints nothing secret. |

## 12. Where to change what

| To change… | Edit |
| --- | --- |
| Which models testers may use | `allowed_models` in `infra/variables.tf` (or your `terraform.tfvars`) |
| Default limits | `default_daily_limit`, `default_monthly_limit` in Terraform; a tester's own in the admin page |
| Log detail | `log_level` in Terraform (`DEBUG` while investigating) |
| Lockout rules | `maxFailures`, `lockMinutes` in `proxy/login.ts` |
| Token lifetime | `tokenLifetimeSeconds` in `shared/tokens.ts` |
| Key and config cache time | `ttlMs` in `shared/params.ts` |
| A new log field | `allowed` in `shared/log.ts` and docs/LOGGING.md §2 together |
| A new AI provider | `providers.ts`, `providerTable` and `match` in `proxy/ai.ts`, `allowed_models` |
| A new admin action | `admin/testers.ts` (route and audit line), `page.html` (button), and its test |
| A new AWS resource or permission | `infra/*.tf` and its `.tftest.hcl` |
