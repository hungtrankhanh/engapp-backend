# Sequences

Every flow of the backend, step by step. Components and terms: [ARCHITECTURE.md](ARCHITECTURE.md).

## 1. First set-up (once)

```mermaid
sequenceDiagram
    actor Owner
    participant Laptop as Owner's Mac (Terraform)
    participant AWS
    participant GitHub as GitHub Actions

    Owner->>Laptop: Fill infra/bootstrap/terraform.tfvars<br/>(account, region, repository)
    Owner->>Laptop: terraform apply in infra/bootstrap
    Laptop->>AWS: Create state bucket, GitHub OIDC provider,<br/>plan role (pull requests) and apply role (main)
    AWS-->>Laptop: Role ARN, bucket name
    Owner->>GitHub: Save repository variables:<br/>AWS_PLAN_ROLE_ARN, AWS_APPLY_ROLE_ARN, AWS_REGION,<br/>AWS_ACCOUNT_ID, TF_STATE_BUCKET
    Owner->>GitHub: Merge to main
    GitHub->>AWS: terraform apply (as the apply role, via OIDC)
    AWS-->>GitHub: Function URLs, Cognito sign-in address
    AWS-->>Owner: Cognito email: temporary admin password
```

## 2. Every change after that

```mermaid
sequenceDiagram
    actor Dev as Owner or AI agent
    participant GH as GitHub
    participant CI as GitHub Actions
    participant AWS
    participant State as S3 state

    Dev->>GH: Push a branch, open a pull request
    GH->>CI: ci.yml
    CI->>CI: npm ci, npm test, build
    CI->>CI: terraform fmt -check, validate
    CI->>AWS: terraform plan (read-only)
    CI-->>GH: Plan shown on the pull request
    Dev->>GH: Review the plan, merge
    GH->>CI: deploy.yml on main
    CI->>State: Take the state lock
    CI->>AWS: terraform apply
    CI->>AWS: GET /health
    CI->>State: Release the lock
    CI-->>GH: Deploy result
```

## 3. Owner signs in to the admin page

```mermaid
sequenceDiagram
    actor Owner
    participant Page as Admin page (browser)
    participant Admin as admin Lambda
    participant Cognito
    participant SSM as Parameter Store

    Owner->>Admin: GET https://<admin-url>/
    Admin->>SSM: Read /engapp/admin/config (pool, client, domain; cached 5 min)
    Admin-->>Page: admin page (settings filled in, strict CSP)
    Page-->>Owner: Sign in button
    Owner->>Page: Sign in
    Page->>Cognito: Hosted sign-in page (code flow, PKCE)
    Owner->>Cognito: Email, password, MFA code
    Cognito-->>Page: Redirect back with a code
    Page->>Cognito: Exchange code for tokens
    Cognito-->>Page: Access token (1 hour)
    Page->>Admin: GET /api/me + token
    Admin->>Admin: Verify token (signature, issuer, client, expiry)
    Admin-->>Page: {email}
    Page-->>Owner: Signed in as owner@example.com
```

## 4. Owner creates a tester

```mermaid
sequenceDiagram
    actor Owner
    participant Page as Admin page
    participant Admin as admin Lambda
    participant DDB as DynamoDB

    Owner->>Page: Create tester "lan"
    Page->>Admin: POST /api/testers {username: "lan"} + token
    Admin->>Admin: Verify token, check the username format
    Admin->>Admin: Make a 20-character password, hash it (scrypt)
    Admin->>DDB: Put TESTER#lan / PROFILE, only if it doesn't exist
    alt new username
        DDB-->>Admin: OK
        Admin-->>Page: {username: "lan", password: "…"} (once)
        Page-->>Owner: Shows the password once, with Copy
        Owner-->>Owner: Sends username and password to the tester
    else username taken
        DDB-->>Admin: Condition failed
        Admin-->>Page: 409 username taken
    end
```

## 5. Owner disables, enables, resets or deletes a tester

```mermaid
sequenceDiagram
    actor Owner
    participant Page as Admin page
    participant Admin as admin Lambda
    participant DDB as DynamoDB

    Owner->>Page: Disable lan
    Page->>Admin: POST /api/testers/lan/disable
    Admin->>DDB: status = disabled
    Note over DDB: The proxy checks status on every call,<br/>so lan's next request gets 403.
    Owner->>Page: Reset password for lan
    Page->>Admin: POST /api/testers/lan/reset-password
    Admin->>DDB: New hash, tokenVersion + 1, unlock
    Admin-->>Page: New password (once)
    Note over DDB: Old tokens stop working (tokenVersion changed).
    Owner->>Page: Delete lan (confirm)
    Page->>Admin: DELETE /api/testers/lan
    Admin->>DDB: Delete PROFILE and all DAY# and MONTH# items
```

## 6. Owner saves or changes an AI key

```mermaid
sequenceDiagram
    actor Owner
    participant Page as Admin page
    participant Admin as admin Lambda
    participant SSM as Parameter Store
    participant Proxy as ai-proxy Lambda

    Owner->>Page: Paste a new Gemini key, Save
    Page->>Admin: PUT /api/keys/gemini {key} + token
    Admin->>Admin: Verify token, check the key isn't empty or too short
    Admin->>SSM: PutParameter /engapp/keys/gemini (SecureString, overwrite)
    Admin-->>Page: Saved (the key is never sent back)
    Page->>Admin: GET /api/keys
    Admin->>SSM: DescribeParameters (metadata only)
    Admin-->>Page: gemini: set, changed today
    Note over Proxy,SSM: The proxy keeps keys in memory for 5 minutes,<br/>then reads the new one. No app update needed.
```

## 7. Tester connects the app

```mermaid
sequenceDiagram
    actor Tester
    participant App as EngApp Settings
    participant Proxy as ai-proxy Lambda
    participant DDB as DynamoDB
    participant SSM as Parameter Store

    Tester->>App: AI engine > EngApp server:<br/>username, password, Test and connect
    App->>Proxy: POST /auth/login {username, password}
    Proxy->>DDB: Get TESTER#name / PROFILE
    Note over Proxy: Unknown name: still one scrypt check, then the same 401
    alt locked (lockedUntil in the future)
        Proxy-->>App: 423 locked
        App-->>Tester: Too many tries, wait 15 minutes
    else password matches, tester disabled
        Proxy-->>App: 403 disabled
        App-->>Tester: This account is turned off
    else password matches
        Proxy->>SSM: Signing key (cached)
        Proxy->>DDB: failedSignIns = 0
        Proxy-->>App: {token, expiresAt: +24 h}
        App->>App: Keychain: username, password, token
        App-->>Tester: Connected
    else wrong username or password
        Proxy->>DDB: failedSignIns + 1 (5th: lockedUntil = now + 15 min)
        Proxy-->>App: 401
        App-->>Tester: Wrong username or password
    end
```

## 8. Mia replies through the server (streaming)

```mermaid
sequenceDiagram
    participant App as EngApp
    participant Proxy as ai-proxy Lambda
    participant DDB as DynamoDB
    participant SSM as Parameter Store
    participant Gemini

    App->>Proxy: POST /ai/gemini/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse<br/>Authorization: Bearer token
    Proxy->>Proxy: Token: signature, expiry
    Proxy->>Proxy: Model on the allowlist?
    Proxy->>DDB: Get profile: active? tokenVersion matches?
    Proxy->>SSM: Gemini key (cached)
    Proxy->>DDB: One transaction: DAY# + 1, MONTH# + 1 if both under the limits, lastUsedAt
    Proxy->>Gemini: Same body, x-goog-api-key
    loop as words arrive
        Gemini-->>Proxy: SSE chunk
        Proxy-->>App: SSE chunk (unchanged)
    end
    Proxy->>Proxy: Log tester, provider, model, status, duration
```

## 9. Limit reached, disabled tester or missing key

```mermaid
sequenceDiagram
    participant App as EngApp
    participant Proxy as ai-proxy Lambda
    participant DDB as DynamoDB

    App->>Proxy: AI call + token
    Proxy->>DDB: Profile and conditional count
    alt over the daily or monthly limit
        Proxy-->>App: 429 {error: limit_reached, reason: daily | monthly}
        App->>App: Use the on-device model; notice "You reached today's limit"
    else tester disabled
        Proxy-->>App: 403
        App->>App: Use on-device; Settings shows Disconnected
    else no key saved for that provider
        Proxy-->>App: 503 no key
        App->>App: Use on-device (as when offline)
    end
```

## 10. Token expired

```mermaid
sequenceDiagram
    participant App as EngApp
    participant Proxy as ai-proxy Lambda
    App->>Proxy: AI call with an expired token
    Proxy-->>App: 401 token expired
    App->>Proxy: POST /auth/login (saved username and password)
    Proxy-->>App: New token
    App->>Proxy: Same AI call again (once)
```

## 11. Owner changes a tester's limits

```mermaid
sequenceDiagram
    actor Owner
    participant Page as Admin page
    participant Admin as admin Lambda
    participant DDB as DynamoDB
    Owner->>Page: lan: 100 a day, 1,000 a month
    Page->>Admin: PUT /api/testers/lan/limits {daily: 100, monthly: 1000}
    Admin->>DDB: Update PROFILE dailyLimit, monthlyLimit
    Admin-->>Page: Saved
    Note over DDB: The next request from lan is checked against the new limits.
```
