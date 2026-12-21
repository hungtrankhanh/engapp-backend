# Code sequences

Every workflow of the backend, step by step through the real files and functions. [CODE-GUIDE.md](CODE-GUIDE.md) explains each function; [SEQUENCES.md](SEQUENCES.md) has the same flows at the level of people and services, without code names.

How to read them: a solid arrow is a call or a request, a dashed arrow is its answer. Boxes named like `login.ts` are files; the text on an arrow names the function. `alt` shows the branches the code can take, `loop` a repeat, `opt` a step that happens only sometimes.

Contents:

- Build and deploy: [1. Build and test](#1-build-and-test) · [2. First set-up](#2-first-set-up) · [3. Pull request](#3-pull-request) · [4. Deploy](#4-deploy)
- Every request: [5. The five layers](#5-the-five-layers-of-every-request) · [6. Health check](#6-health-check)
- Admin: [7. Page load](#7-admin-page-load) · [8. Sign-in](#8-admin-sign-in) · [9. API guard](#9-the-api-guard) · [10. List testers](#10-list-testers) · [11. Create](#11-create-a-tester) · [12. Disable or enable](#12-disable-or-enable-a-tester) · [13. Reset password](#13-reset-a-password) · [14. Delete](#14-delete-a-tester) · [15. Limits](#15-change-a-testers-limits) · [16. Save a key](#16-save-an-ai-key) · [17. Key status](#17-show-which-keys-are-set) · [18. Sign out](#18-admin-signs-out)
- Tester sign-in: [19. Success](#19-tester-signs-in) · [20. Refused](#20-sign-in-refused-wrong-password-lockout-disabled) · [21. Signing key](#21-the-signing-key-is-made-on-first-use)
- AI calls: [22. A streamed reply](#22-a-streamed-reply) · [23. Refusals](#23-every-refusal-in-order) · [24. Counting](#24-counting-a-request) · [25. Provider trouble](#25-provider-unreachable-or-too-slow) · [26. App hangs up](#26-the-app-hangs-up-mid-reply)
- With the app: [27. Expired token](#27-the-app-signs-in-again-after-a-401) · [28. Limit or disabled](#28-the-app-falls-back-at-the-limit-or-when-disabled)
- Operations: [29. Investigate a request](#29-investigate-a-problem-with-a-request-id) · [30. Smoke check](#30-the-go-live-smoke-check)

## 1. Build and test

What `npm test` and `npm run build` do, on your Mac or in GitHub Actions.

```mermaid
sequenceDiagram
    actor Dev as You or CI
    participant NPM as npm (package.json)
    participant TSC as tsc (tsconfig.json)
    participant VT as Vitest (vitest.config.ts)
    participant ES as build.mjs (esbuild)
    participant TF as Terraform archive_file

    Dev->>NPM: npm ci
    Dev->>NPM: npm run typecheck
    NPM->>TSC: tsc --noEmit
    TSC-->>Dev: type errors, or none
    Dev->>NPM: npm test
    NPM->>VT: vitest run test/**/*.test.ts
    Note over VT: html-as-text plugin loads page.html as a string<br/>in-memory stores, aws-sdk-client-mock, a stub AI server
    VT-->>Dev: pass or fail per test
    Dev->>NPM: npm run build
    NPM->>ES: node build.mjs
    ES->>ES: bundle src/proxy/handler.ts to dist/proxy/index.mjs
    ES->>ES: bundle src/admin/handler.ts to dist/admin/index.mjs
    Note over ES: one minified ES module each, node target,<br/>.html as text, a createRequire banner for the AWS SDK
    ES-->>Dev: dist/ ready
    Note over TF: at plan or apply, modules/lambda zips dist/proxy and dist/admin
```

## 2. First set-up

Done once by you, from your Mac (docs/DEPLOYMENT.md §2). It creates what every later deploy needs.

```mermaid
sequenceDiagram
    actor Owner as You (Mac)
    participant BS as infra/bootstrap (Terraform)
    participant AWS as AWS account
    participant GH as GitHub repository settings
    participant INF as infra (Terraform)

    Owner->>BS: fill terraform.tfvars (account, region, repository, bucket name)
    Owner->>BS: terraform init, then terraform apply
    BS->>AWS: aws_s3_bucket state, with versioning, encryption, public access block, TLS-only policy
    BS->>AWS: aws_iam_openid_connect_provider github
    BS->>AWS: aws_iam_role plan (trust: pull requests of the repository, read-only, keys denied)
    BS->>AWS: aws_iam_role apply (trust: main branch only, engapp-* only, keys denied)
    BS-->>Owner: outputs state_bucket, plan_role_arn, apply_role_arn
    Owner->>GH: set variables AWS_ACCOUNT_ID, AWS_REGION, TF_STATE_BUCKET, AWS_PLAN_ROLE_ARN, AWS_APPLY_ROLE_ARN, ADMIN_EMAIL, COGNITO_DOMAIN_PREFIX
    Note over GH: from now on ci.yml and deploy.yml stop skipping their AWS jobs
    Owner->>INF: merge to main (workflow 4) makes everything else
```

## 3. Pull request

`ci.yml`: what happens when you open or update a pull request.

```mermaid
sequenceDiagram
    actor Dev as You
    participant GH as GitHub
    participant CI as ci.yml
    participant BA as actions/build
    participant STS as AWS STS
    participant TF as terraform (infra)
    participant S3 as State bucket

    Dev->>GH: open or update a pull request
    GH->>CI: run job check
    CI->>BA: npm ci, typecheck, test, build
    CI->>BA: terraform fmt -check, validate, test (infra and infra/bootstrap)
    BA-->>CI: pass or fail
    alt AWS_PLAN_ROLE_ARN is set
        GH->>CI: run job plan
        CI->>GH: request an OIDC token (id-token: write)
        CI->>STS: AssumeRoleWithWebIdentity as the plan role
        STS-->>CI: short-lived read-only credentials
        CI->>TF: terraform init with the state bucket
        TF->>S3: read the state
        CI->>TF: terraform plan -lock=false
        TF-->>CI: what would change
        CI->>GH: write the plan into the run summary
    else not set yet
        Note over CI: the plan job is skipped
    end
    GH-->>Dev: checks green or red, plan to read
```

## 4. Deploy

`deploy.yml`: what a merge to `main` does. There are no manual steps in the AWS console.

```mermaid
sequenceDiagram
    actor Dev as You
    participant GH as GitHub
    participant DP as deploy.yml
    participant BA as actions/build
    participant STS as AWS STS
    participant TF as terraform (infra)
    participant S3 as State bucket
    participant AWS as AWS services
    participant PX as ai-proxy URL

    Dev->>GH: merge the pull request into main
    GH->>DP: run job deploy (skipped until AWS_APPLY_ROLE_ARN is set)
    DP->>BA: the same checks and build as workflow 3
    DP->>STS: AssumeRoleWithWebIdentity as the apply role (main only)
    STS-->>DP: short-lived credentials
    DP->>TF: terraform init, terraform apply
    TF->>S3: take the state lock (use_lockfile)
    TF->>TF: modules/lambda archive_file zips dist/proxy and dist/admin
    TF->>AWS: create or update Lambdas, URLs, roles, log groups, table, Cognito, config parameter, saved queries
    TF->>S3: write the new state, release the lock
    TF-->>DP: outputs ai_proxy_url, admin_url
    DP->>PX: GET /health
    PX-->>DP: 200 ok
    DP-->>GH: deploy green
```

## 5. The five layers of every request

Every request to either Lambda goes through these layers. Later diagrams start at the route.

```mermaid
sequenceDiagram
    participant C as App or browser
    participant URL as Function URL (AWS)
    participant ST as stream.ts lambdaHandler
    participant HT as http.ts
    participant LG as log.ts
    participant RT as routes.ts
    participant FT as feature file

    C->>URL: HTTPS request, maybe with x-request-id
    URL->>ST: event, responseStream, context.awsRequestId
    ST->>HT: fromFunctionUrlEvent(event, awsRequestId)
    Note over HT: decode a base64 body, keep the caller's ID<br/>only if it matches safeRequestId
    HT-->>ST: HttpRequest
    ST->>HT: serve(service, route)(request)
    HT->>LG: createLogger(service, requestId, LOG_LEVEL)
    HT->>RT: route(request, log)
    RT->>FT: the matching feature route
    FT->>LG: its own events (login.success, ai.request, admin.tester_created...)
    FT-->>RT: HttpResponse
    RT-->>HT: HttpResponse
    alt the route threw
        HT->>LG: error unhandled
        HT->>HT: json(500, internal, requestId)
    end
    HT->>LG: http.response (method, path, status, durationMs, coldStart)
    HT-->>ST: response plus header x-request-id
    ST->>URL: HttpResponseStream.from(status, headers), write body
    opt response.stream (an AI reply)
        loop each piece
            ST->>URL: write piece (wait for drain when slow)
        end
    end
    ST->>URL: end
    URL-->>C: status, headers, body
```

## 6. Health check

```mermaid
sequenceDiagram
    participant C as Deploy job or smoke.sh
    participant HT as http.ts serve
    participant PR as proxy/routes.ts createProxyRoute

    C->>HT: GET /health
    HT->>PR: route(request, log)
    PR->>PR: method GET and path /health
    PR-->>HT: text(200, ok)
    HT-->>C: 200 ok, x-request-id
```

## 7. Admin page load

```mermaid
sequenceDiagram
    actor Owner as Your browser
    participant AR as admin/routes.ts
    participant CF as admin/handler.ts config()
    participant PM as params.ts cachedParameter
    participant SSM as Parameter Store

    Owner->>AR: GET /
    AR->>CF: config()
    CF->>PM: the cached /engapp/admin/config
    alt cached less than 5 minutes ago
        PM-->>CF: cached text
    else
        PM->>SSM: GetParameter /engapp/admin/config
        SSM-->>PM: userPoolId, clientId, domain, region
    end
    CF-->>AR: AdminConfig
    AR->>AR: nonce() 16 random bytes
    AR->>AR: renderPage(config, nonce)
    Note over AR: page.html with the nonce and the clientId and domain,<br/>CSP, no-store, DENY framing, no referrer, nosniff
    AR-->>Owner: 200 the page
    Owner->>Owner: page script start()
```

## 8. Admin sign-in

The authorization code flow with PKCE, as `page.html` runs it, then the first API call.

```mermaid
sequenceDiagram
    actor Owner as You
    participant PG as page.html script
    participant SS as sessionStorage
    participant CG as Cognito hosted page
    participant AR as admin/routes.ts
    participant AU as admin/auth.ts

    Owner->>PG: click Sign in
    PG->>PG: signIn(): random verifier and state, challenge = SHA-256(verifier)
    PG->>SS: save verifier and state
    PG->>CG: redirect to /oauth2/authorize with client_id, challenge, state
    Owner->>CG: email, password, authenticator code
    CG-->>PG: redirect back to / with code and state
    PG->>PG: start() sees code, finishSignIn(params)
    PG->>SS: read and remove verifier and state
    alt state differs
        PG-->>Owner: Sign-in expired. Try again.
    else state matches
        PG->>CG: POST /oauth2/token with code and verifier
        CG-->>PG: access_token (1 hour)
        PG->>SS: save accessToken
        PG->>AR: api(/api/me) with Bearer access token
        AR->>AU: checkAdmin(request, verifier(config))
        AU->>AU: cognitoVerify: signature, issuer, client, token_use, expiry
        AU-->>AR: email
        AR-->>PG: 200 email
        PG->>PG: show(in, email), loadTesters(), loadKeys()
    end
```

## 9. The API guard

Every `/api/...` call passes this check first (`admin/routes.ts` `createRoute`).

```mermaid
sequenceDiagram
    participant PG as page.html api()
    participant AR as admin/routes.ts createRoute
    participant AU as admin/auth.ts checkAdmin
    participant JV as aws-jwt-verify
    participant LG as log.ts
    participant RT as testerRoutes or keyRoutes

    PG->>AR: any /api request with Authorization Bearer
    AR->>AR: reusedVerifier()(config) (one verifier per pool and client)
    AR->>AU: checkAdmin(request, verify)
    alt no Bearer header
        AU-->>AR: denied no_token
    else
        AU->>JV: verify(token)
        alt valid
            JV-->>AU: payload, username = email
            AU-->>AR: email
        else expired
            AU-->>AR: denied expired
        else any other problem
            AU-->>AR: denied bad_token
        else Cognito unreachable (FetchError)
            AU-->>AR: throws, serve answers 500
        end
    end
    alt denied
        AR->>LG: warn admin.denied reason
        AR-->>PG: 401 unauthorized
        PG->>PG: remove accessToken, show(out)
    else allowed
        AR->>RT: route(request, log, email)
        RT-->>AR: response, or undefined
        AR-->>PG: the response, or 404
    end
```

## 10. List testers

```mermaid
sequenceDiagram
    participant PG as page.html loadTesters()
    participant TR as admin/testers.ts testerRoutes
    participant ST as shared/testers.ts list()
    participant LM as limits.ts periodKeys
    participant DB as DynamoDB engapp-testers

    PG->>TR: GET /api/testers
    TR->>ST: list(now)
    ST->>LM: periodKeys(now)
    LM-->>ST: today's and this month's keys (UTC)
    loop until no LastEvaluatedKey
        ST->>DB: Scan, filter sk is PROFILE, today or this month
        DB-->>ST: profiles and counter items
    end
    ST->>ST: join counts to profiles, sort by name
    ST-->>TR: TesterSummary list (no hash, no sign-in counters)
    TR-->>PG: 200 testers and defaults
    PG->>PG: build the table (today and month against limits, buttons)
```

## 11. Create a tester

```mermaid
sequenceDiagram
    actor Owner as You
    participant PG as page.html
    participant TR as admin/testers.ts
    participant PW as passwords.ts
    participant ST as shared/testers.ts create()
    participant DB as DynamoDB
    participant LG as log.ts

    Owner->>PG: type a username, click Create
    PG->>TR: POST /api/testers {username}
    TR->>TR: jsonBody, validUsername check
    alt not 3 to 32 of a-z 0-9 - _
        TR-->>PG: 400 bad_request
    else valid
        TR->>PW: newPassword() 20 characters
        TR->>PW: hashPassword(plain)
        PW-->>TR: scrypt$N$r$p$salt$key
        TR->>ST: create(username, hash, now)
        ST->>DB: PutItem PROFILE if attribute_not_exists(pk)
        alt name taken
            DB-->>ST: ConditionalCheckFailed
            ST-->>TR: false
            TR-->>PG: 409 username_taken
        else created
            ST-->>TR: true
            TR->>LG: info admin.tester_created admin, target
            TR-->>PG: 201 username and password
            PG->>PG: showSecret() once, then loadTesters()
            Owner->>Owner: send the username and password to the tester
        end
    end
```

## 12. Disable or enable a tester

The change takes effect on the tester's very next AI call, because every call reads the profile (workflow 23).

```mermaid
sequenceDiagram
    participant PG as page.html
    participant TR as admin/testers.ts
    participant ST as shared/testers.ts setStatus()
    participant DB as DynamoDB
    participant LG as log.ts
    participant AZ as proxy/authorize.ts (next AI call)

    PG->>TR: POST /api/testers/NAME/disable (or /enable)
    TR->>ST: setStatus(name, disabled or active)
    ST->>DB: UpdateItem status if the profile exists
    alt no such tester
        TR-->>PG: 404
    else
        TR->>LG: info admin.tester_disabled (or enabled)
        TR-->>PG: 200 username and status
    end
    Note over AZ: authorizeTester reads status on every call:<br/>disabled now answers 403 disabled
```

## 13. Reset a password

```mermaid
sequenceDiagram
    participant PG as page.html
    participant TR as admin/testers.ts
    participant PW as passwords.ts
    participant ST as shared/testers.ts resetPassword()
    participant DB as DynamoDB
    participant AZ as proxy/authorize.ts (next AI call)

    PG->>PG: confirm()
    PG->>TR: POST /api/testers/NAME/reset-password
    TR->>PW: newPassword(), hashPassword()
    TR->>ST: resetPassword(name, hash)
    ST->>DB: UpdateItem new hash, failedSignIns 0, remove lockedUntil, tokenVersion + 1
    ST-->>TR: true
    TR-->>PG: 200 username and the new password, shown once
    Note over AZ: an old token carries the old ver:<br/>tokenVersion differs, so 401 revoked.<br/>The app signs in again with the new password.
```

## 14. Delete a tester

```mermaid
sequenceDiagram
    participant PG as page.html
    participant TR as admin/testers.ts
    participant ST as shared/testers.ts delete()
    participant DB as DynamoDB

    PG->>PG: confirm()
    PG->>TR: DELETE /api/testers/NAME
    TR->>ST: delete(name)
    loop pages
        ST->>DB: Query pk = TESTER#NAME (keys only)
        DB-->>ST: the profile and every counter item
    end
    alt nothing found
        ST-->>TR: false
        TR-->>PG: 404
    else
        loop 25 items at a time
            loop until none unprocessed (at most 5 tries)
                ST->>DB: BatchWriteItem deletes
                DB-->>ST: UnprocessedItems
            end
        end
        ST-->>TR: true
        TR-->>PG: 200 deleted, audit admin.tester_deleted
    end
    Note over DB: the tester's tokens now fail with 401 revoked (profile missing)
```

## 15. Change a tester's limits

```mermaid
sequenceDiagram
    participant PG as page.html limitsForm()
    participant TR as admin/testers.ts
    participant LM as limits.ts parseLimits
    participant ST as shared/testers.ts setLimits()
    participant DB as DynamoDB

    PG->>TR: PUT /api/testers/NAME/limits {daily, monthly}
    TR->>LM: parseLimits(body)
    alt not whole numbers from 0 to 1,000,000
        TR-->>PG: 400 bad_request
    else
        TR->>ST: setLimits(name, limits)
        ST->>DB: UpdateItem dailyLimit, monthlyLimit if the profile exists
        TR-->>PG: 200 the new limits, audit admin.limits_changed
        PG->>PG: loadTesters()
    end
    Note over ST: the next countRequest uses limitsFor(profile, defaults)
```

## 16. Save an AI key

And how the ai-proxy starts using it.

```mermaid
sequenceDiagram
    actor Owner as You
    participant PG as page.html loadKeys() form
    participant KR as admin/keys.ts keyRoutes
    participant KS as admin/keys.ts ssmKeyStore
    participant SSM as Parameter Store
    participant LG as log.ts
    participant PX as proxy/handler.ts keyReaders
    participant PM as params.ts cachedParameter

    Owner->>PG: paste the Gemini key, click Save
    PG->>KR: PUT /api/keys/gemini {key}
    KR->>KR: isProvider, trim, 20 to 512 characters, no spaces
    alt invalid
        KR-->>PG: 400 bad_request
    else
        KR->>KS: save(gemini, key)
        KS->>SSM: PutParameter /engapp/keys/gemini SecureString, overwrite
        KR->>LG: info admin.key_saved target gemini (never the key)
        KR-->>PG: 200 set true
        PG->>PG: clear the field, loadKeys()
    end
    Note over PX,PM: in the ai-proxy, each key is cached 5 minutes
    PX->>PM: next AI call after the cache expires
    PM->>SSM: GetParameter /engapp/keys/gemini with decryption
    SSM-->>PM: the new key, used from now on
```

## 17. Show which keys are set

The admin Lambda may write keys but is denied reading them, so it lists only names and dates.

```mermaid
sequenceDiagram
    participant PG as page.html loadKeys()
    participant KR as admin/keys.ts keyRoutes
    participant KS as ssmKeyStore status()
    participant SSM as Parameter Store

    PG->>KR: GET /api/keys
    KR->>KS: status()
    loop until no NextToken
        KS->>SSM: DescribeParameters, name begins with /engapp/keys/
        SSM-->>KS: names and LastModifiedDate (no values)
    end
    KS->>KS: for gemini, claude, openai: set and updatedAt, or not set
    KS-->>KR: KeyStatus list
    KR-->>PG: 200 keys
```

## 18. Admin signs out

```mermaid
sequenceDiagram
    actor Owner as You
    participant PG as page.html signOut()
    participant SS as sessionStorage
    participant CG as Cognito /logout

    Owner->>PG: click Sign out
    PG->>SS: clear()
    PG->>CG: redirect with client_id and logout_uri
    CG-->>PG: back to / signed out
```

## 19. Tester signs in

The app's Settings, "Test and connect" (`ServerClient.signIn` in the app).

```mermaid
sequenceDiagram
    participant App as App ServerClient
    participant PR as proxy/routes.ts
    participant LI as proxy/login.ts loginRoute
    participant ST as shared/testers.ts
    participant PW as passwords.ts
    participant TK as tokens.ts
    participant SK as signingKey (params.ts)
    participant LG as log.ts

    App->>PR: POST /auth/login {username, password}, x-request-id
    PR->>LI: route(request, log)
    LI->>LI: credentials(jsonBody(request))
    LI->>ST: get(username) (validUsername first, consistent read)
    ST-->>LI: TesterProfile
    LI->>LI: lockedUntil in the future? no
    LI->>PW: checkPassword(password, passwordHash)
    PW-->>LI: true
    LI->>LI: status active
    opt earlier failures or an old lock
        LI->>ST: saveSignIn(username, 0)
    end
    LI->>SK: signingKey()
    SK-->>LI: the key (cached 5 minutes)
    LI->>TK: signToken(username, tokenVersion, key, now)
    TK-->>LI: token and expiresAt (24 hours)
    LI->>LG: info login.success tester
    LI-->>App: 200 {token, expiresAt}, cache-control no-store
    App->>App: save username, password and token in the Keychain
```

## 20. Sign-in refused: wrong password, lockout, disabled

```mermaid
sequenceDiagram
    participant App as App ServerClient
    participant LI as proxy/login.ts loginRoute
    participant ST as shared/testers.ts
    participant PW as passwords.ts
    participant LG as log.ts

    App->>LI: POST /auth/login
    alt body not {username, password}
        LI-->>App: 400 bad_request
    end
    LI->>ST: get(username)
    alt locked and lockedUntil not passed
        LI->>LG: warn login.failed reason locked
        LI-->>App: 423 locked, retry-after seconds
    else
        alt unknown username
            LI->>PW: checkPassword against dummyHash (same time as a real check)
            LI->>LG: warn login.failed wrong_credentials
            LI-->>App: 401 wrong_credentials
        else wrong password
            LI->>PW: checkPassword: false
            LI->>LI: failures = previous + 1 (an expired lock starts at 0)
            alt failures reach 5
                LI->>ST: saveSignIn(username, 0, now + 15 minutes)
                LI->>LG: warn login.locked lockedUntil
            else
                LI->>ST: saveSignIn(username, failures)
            end
            LI-->>App: 401 wrong_credentials
        else right password but disabled
            LI->>LG: warn login.failed reason disabled
            LI-->>App: 403 disabled
        end
    end
    Note over App: Settings shows wrong username or password,<br/>too many tries, or account turned off
```

## 21. The signing key is made on first use

Terraform never holds the token signing key. The first sign-in after the first deploy creates it (`params.ts` `createIfMissing`).

```mermaid
sequenceDiagram
    participant LI as login.ts or authorize.ts
    participant CP as cachedParameter (5 minutes)
    participant CM as createIfMissing(newSigningKey)
    participant TK as tokens.ts newSigningKey
    participant SSM as Parameter Store

    LI->>CP: signingKey()
    alt cached
        CP-->>LI: the key
    else
        CP->>CM: read /engapp/token-signing-key
        CM->>SSM: GetParameter with decryption
        alt it exists
            SSM-->>CM: the key
        else ParameterNotFound (first ever)
            CM->>TK: newSigningKey() 32 random bytes
            CM->>SSM: PutParameter SecureString, Overwrite false
            alt another cold start created it first
                SSM-->>CM: ParameterAlreadyExists
                CM->>SSM: GetParameter (use the winner's)
            end
        end
        CM-->>CP: the key
        CP-->>LI: the key
    end
```

## 22. A streamed reply

Mia's reply through the server: the app's `ServerProvider` sends Gemini's request with the tester's token.

```mermaid
sequenceDiagram
    participant App as App ServerProvider
    participant ST as stream.ts lambdaHandler
    participant AI as proxy/ai.ts aiRoute
    participant AZ as proxy/authorize.ts
    participant DB as shared/testers.ts
    participant KY as keys (params.ts)
    participant G as Gemini API
    participant LG as log.ts

    App->>ST: POST /ai/gemini/v1beta/models/MODEL:streamGenerateContent?alt=sse<br/>Authorization Bearer token, x-request-id
    ST->>AI: route(request, log) through serve
    AI->>AI: match(request): gemini, model from the path, stream, drop any key query
    AI->>AZ: authorizeTester(request, deps)
    AZ-->>AI: ok, tester profile
    AI->>AI: body under 6 MB, model present and in allowedModels
    AI->>KY: keys(gemini)
    KY-->>AI: the server's Gemini key (cached 5 minutes)
    AI->>DB: countRequest(tester, now, limitsFor(profile, defaults))
    DB-->>AI: counted
    AI->>LG: info ai.request tester, provider, model, stream
    AI->>G: fetch POST same body, x-goog-api-key, 55 s timeout
    G-->>AI: 200, text/event-stream headers
    AI-->>ST: response status 200, headers, stream relay()
    ST-->>App: status and headers
    loop each piece from Gemini
        G-->>AI: bytes
        AI-->>ST: relay() yields the piece (notes first byte)
        ST-->>App: write piece
    end
    G-->>AI: end of body
    AI->>LG: info ai.response status, upstreamRequestId, durationMs, firstByteMs
    ST-->>App: end
    App->>App: GeminiProvider reads the events, Mia's words appear
```

## 23. Every refusal, in order

The checks in `aiRoute` and `authorizeTester` run in this order; the first that fails answers. Each refusal is logged as `ai.refused` with its reason. Counting runs last, so a refused call never uses quota.

```mermaid
sequenceDiagram
    participant App as App
    participant AI as proxy/ai.ts aiRoute
    participant AZ as proxy/authorize.ts
    participant TK as tokens.ts readToken
    participant DB as shared/testers.ts
    participant KY as keys

    App->>AI: POST /ai/...
    AI->>AI: match(request)
    alt not a served path or not POST
        AI-->>App: undefined, so routes.ts answers 404 not_found
    end
    AI->>AZ: authorizeTester
    alt no Bearer header
        AZ-->>App: 401 unauthorized no_token
    end
    AZ->>TK: readToken(token, signingKey, now)
    alt signature wrong or claims malformed
        AZ-->>App: 401 unauthorized bad_token
    else expired
        AZ-->>App: 401 unauthorized expired
    end
    AZ->>DB: get(claims.sub)
    alt deleted or tokenVersion differs (password reset)
        AZ-->>App: 401 unauthorized revoked
    else status disabled
        AZ-->>App: 403 disabled
    end
    alt body over 6 MB
        AI-->>App: 413 too_large
    else no model
        AI-->>App: 400 no_model
    else model not in allowedModels
        AI-->>App: 404 model_not_allowed
    end
    AI->>KY: keys(provider)
    alt never saved
        AI-->>App: 503 no_key
    end
    AI->>DB: countRequest
    alt missing (deleted a moment ago)
        AI-->>App: 401 revoked
    else daily or monthly
        AI-->>App: 429 limit_reached, reason daily or monthly
    else counted
        AI->>AI: forward to the provider (workflow 22)
    end
```

## 24. Counting a request

`shared/testers.ts` `countRequest`: three updates in one DynamoDB transaction, all or nothing.

```mermaid
sequenceDiagram
    participant AI as proxy/ai.ts
    participant CR as testers.ts countRequest
    participant LM as limits.ts
    participant DB as DynamoDB TransactWriteItems

    AI->>CR: countRequest(username, now, limits)
    alt a limit is 0
        CR-->>AI: daily or monthly (no write)
    end
    CR->>LM: periodKeys(now)
    LM-->>CR: today's key, this month's key, their expiry times
    loop at most 3 attempts
        CR->>DB: 1. today's counter +1 if requests under the daily limit<br/>2. this month's counter +1 if under the monthly limit<br/>3. PROFILE lastUsedAt = now if the profile exists
        alt all three pass
            DB-->>CR: done
            CR-->>AI: counted
        else cancelled
            DB-->>CR: TransactionCanceledException with a reason per item
            alt item 1 ConditionalCheckFailed
                CR-->>AI: daily
            else item 2 ConditionalCheckFailed
                CR-->>AI: monthly
            else item 3 ConditionalCheckFailed
                CR-->>AI: missing
            else TransactionConflict (two calls at once)
                CR->>CR: try again
            end
        end
    end
    Note over DB: counter items carry expiresAt, removed by TTL after 40 or 400 days
```

## 25. Provider unreachable or too slow

```mermaid
sequenceDiagram
    participant App as App
    participant AI as proxy/ai.ts aiRoute
    participant AB as AbortController (55 s)
    participant P as AI provider
    participant LG as log.ts

    AI->>AB: setTimeout(abort, 55 s)
    AI->>P: fetch with abort.signal
    alt cannot connect
        P--xAI: network error
        AI->>LG: error ai.response status 502 reason upstream_error
        AI-->>App: 502 upstream_unreachable
    else no answer within 55 s
        AB->>AI: abort
        AI->>LG: error ai.response status 502 reason timeout
        AI-->>App: 502 upstream_unreachable
    else provider answers 5xx or 4xx
        P-->>AI: its status and body
        AI-->>App: the same status and body (relayed)
        AI->>LG: ai.response ERROR for 5xx, WARN for 4xx, upstreamRequestId
    else stops sending mid-reply
        P--xAI: read fails
        AI->>LG: warn ai.stream_aborted reason upstream_closed (or timeout), bytes
        AI-->>App: the reply ends early
    end
    Note over App: the app shows the request ID under Mia couldn't reply,<br/>or falls back to the device if nothing had arrived
```

## 26. The app hangs up mid-reply

When the learner leaves the chat, the app cancels; the server stops the provider call too, so nothing is wasted.

```mermaid
sequenceDiagram
    participant App as App
    participant ST as stream.ts lambdaHandler
    participant RL as ai.ts relay()
    participant P as AI provider
    participant LG as log.ts

    loop pieces
        P-->>RL: bytes
        RL-->>ST: yield piece
        ST-->>App: write
    end
    App--xST: connection closed
    ST->>ST: out.destroyed, stop reading (break)
    ST->>RL: the generator is closed (finally runs)
    RL->>RL: finished is false
    RL->>P: abort() the fetch
    RL->>LG: warn ai.stream_aborted reason client_closed, bytes
    RL->>LG: ai.response status, durationMs, firstByteMs
    ST->>ST: out.end()
```

## 27. The app signs in again after a 401

The app side of BE-09 (`ServerProvider` in EngApp). Tokens last 24 hours; the app keeps the username and password in the Keychain to get a new one.

```mermaid
sequenceDiagram
    participant SP as App ServerProvider
    participant GP as App GeminiProvider (server route)
    participant PX as ai-proxy
    participant SC as App ServerClient
    participant KC as App Keychain

    SP->>GP: stream(request), new request ID 1
    GP->>PX: POST /ai/gemini/... Bearer old token
    PX-->>GP: 401 unauthorized expired
    GP-->>SP: http 401, nothing streamed yet
    SP->>KC: read username and password
    SP->>SC: signIn(username, password)
    SC->>PX: POST /auth/login
    PX-->>SC: 200 new token
    SP->>KC: save the new token
    SP->>GP: stream(request) again, new request ID 2
    GP->>PX: POST /ai/gemini/... Bearer new token
    PX-->>GP: 200 streamed reply
    GP-->>SP: Mia's words
    Note over SP: a second 401, or a failed sign-in,<br/>is not retried: the error carries its request ID
```

## 28. The app falls back at the limit or when disabled

The app side of BE-09: `ServerProvider`, `ServerGate` and `AIRouter` in EngApp.

```mermaid
sequenceDiagram
    participant RT as App AIRouter
    participant SP as App ServerProvider
    participant GT as App ServerGate
    participant PX as ai-proxy
    participant DV as On-device model
    participant KC as App Keychain

    RT->>SP: Mia's reply
    SP->>PX: POST /ai/gemini/...
    alt 429 limit_reached
        PX-->>SP: 429
        SP->>GT: block until the next UTC day
        SP-->>RT: server error 429 with request ID, before any words
        RT->>DV: answer this reply on the device (TALK-17 fallback)
        Note over RT: later replies: serverLimitReached and no own key,<br/>so on device with the server limit notice
    else 403 disabled
        PX-->>SP: 403
        SP->>KC: remove the token
        SP-->>RT: server error 403 with request ID
        RT->>DV: answer on the device
        Note over RT: no key left, so on device. Settings shows Disconnected
    end
```

## 29. Investigate a problem with a request ID

```mermaid
sequenceDiagram
    actor Owner as You
    participant App as App or admin page
    participant CW as CloudWatch Logs Insights
    participant Q as Saved query engapp/one-request (queries.tf)

    App-->>Owner: an error with Request ID ABC
    Owner->>CW: open Logs Insights, pick saved query engapp/one-request
    CW->>Q: load the query over both Lambdas' log groups
    Owner->>CW: replace PASTE-REQUEST-ID with ABC, run
    CW-->>Owner: every line of that request in order:<br/>ai.refused or ai.request, ai.response, http.response
    Owner->>Owner: read event, reason, status, upstreamStatus, upstreamRequestId
    opt more detail
        Owner->>Owner: set log_level DEBUG in Terraform, merge, reproduce, set it back
    end
```

## 30. The go-live smoke check

`scripts/smoke.sh` after the first deploy (BE-10). It costs a fraction of a cent.

```mermaid
sequenceDiagram
    actor Owner as You (Mac)
    participant SM as scripts/smoke.sh
    participant PX as ai-proxy
    participant G as Gemini

    Owner->>SM: PROXY_URL=... TESTER_USERNAME=smoke scripts/smoke.sh
    SM->>Owner: ask the password (hidden)
    SM->>PX: GET /health
    PX-->>SM: 200 ok with x-request-id (PASS)
    SM->>PX: POST /auth/login with a wrong password
    PX-->>SM: 401 (PASS)
    SM->>PX: POST /auth/login with the real password
    PX-->>SM: 200 token, kept only in a temporary file
    SM->>PX: a model not on the allowlist
    PX-->>SM: 404 (PASS)
    SM->>PX: generateContent, 5 output tokens
    PX->>G: forwarded with the server's key
    G-->>PX: OK
    PX-->>SM: 200 (PASS)
    SM->>PX: streamGenerateContent?alt=sse
    PX-->>SM: 200 with data: events (PASS)
    SM-->>Owner: All checks passed (each line with its request ID), temporary file deleted
```
