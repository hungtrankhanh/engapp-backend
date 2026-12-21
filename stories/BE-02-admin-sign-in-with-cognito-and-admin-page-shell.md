# BE-02: Admin sign-in with Cognito and the admin page shell

| Field | Value |
| --- | --- |
| Epic | Backend for testers |
| Release | Testers |
| Estimate | 2 days |
| Depends on | [BE-01](BE-01-terraform-foundation-and-deploy-pipeline.md) |
| Unblocks | BE-03 BE-04 |
| Status | Planned |

## User story

As the owner, I want to sign in to an admin page with my password and a one-time code, so that only I can manage testers and keys.

## Why

The admin page changes who may spend the AI keys; it must be locked properly.

## Scope

- Cognito user pool: no self sign-up, MFA required (authenticator app), one admin user from `admin_email`, managed login page, app client with code flow and PKCE
- Lambda `admin` with its own IAM role, Function URL (buffered) and logs (same logger and settings as `ai-proxy`)
- `GET /` serves the admin page (one HTML file with inline CSS and JavaScript): Sign in, Sign out, an empty testers area
- Every `/api/*` request checks the Cognito access token (`aws-jwt-verify`); `GET /api/me` returns the signed-in email to prove it

## Out of scope

- Tester management (BE-03)
- Keys (BE-04)

## Acceptance criteria

- [ ] Given I open the admin URL and I'm not signed in, then I see only a Sign in button
- [ ] Given I sign in with my password and MFA code, then the page shows my email and Sign out
- [ ] Given a request to `/api/*` without a valid Cognito token, then it gets 401 and an `admin.denied` log line with the reason
- [ ] Given the first deploy, then Cognito emails a temporary password to `admin_email` and asks for a new one and MFA set-up at first sign-in

## Technical notes

- The admin page and its API share one address: no CORS
- Callback and sign-out URLs come from the Function URL in Terraform

## References

- [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md), [docs/SEQUENCES.md](../docs/SEQUENCES.md), [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md)

## Tests

- Vitest: `/` returns HTML; `/api/me` with a valid token (signed by a test key) returns the email; missing, expired or wrong-pool tokens get 401
- Manual: first sign-in with MFA

## Definition of done

- [ ] Implementation plan written first, with the least code change (CLAUDE.md format)
- [ ] Tests written first and seen failing (red) before the implementation; then all green
- [ ] `npm test` passes; `terraform fmt -check` and `terraform validate` pass; CI green
- [ ] Every acceptance criterion above checked by a test or a recorded manual check (after a deploy)
- [ ] No secret in the repo, Terraform state, logs or a response
- [ ] `docs/` updated if the design changed (and the decisions log in `docs/ARCHITECTURE.md`)
