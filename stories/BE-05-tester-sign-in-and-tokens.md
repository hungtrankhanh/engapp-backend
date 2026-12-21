# BE-05: Tester sign-in and tokens

| Field | Value |
| --- | --- |
| Epic | Backend for testers |
| Release | Testers |
| Estimate | 2 days |
| Depends on | [BE-01](BE-01-terraform-foundation-and-deploy-pipeline.md), [BE-03](BE-03-admin-create-and-manage-testers.md) |
| Unblocks | BE-06, app BE-08 |
| Status | Green |

## User story

As a tester, I want to sign in once with my username and password, so that the app can use the server for a day without asking again.

## Why

AI calls need to know which tester is calling, without sending the password every time.

## Scope

- `/engapp/token-signing-key` SecureString: 32 random bytes the proxy creates on first use (never in Terraform state; revised 2026-12-21, see the decisions log)
- `POST /auth/login` on `ai-proxy`: checks the scrypt hash, returns `{token, expiresAt}`; token = HMAC-SHA256 signed, 24 hours, holds the username
- Lockout: 5 wrong passwords in a row lock the tester for 15 minutes (423); success resets the count
- Shared token check used by BE-06: signature, expiry, `tokenVersion` and tester still active (a password reset ends old tokens)

## Out of scope

- AI forwarding (BE-06)
- The app side (BE-08)

## Acceptance criteria

- [ ] Given an active tester with the right password, then I get a token valid for 24 hours
- [ ] Given a wrong password, then 401 with no hint whether the username exists
- [ ] Given 5 wrong passwords in a row, then the 6th try, even with the right password, gets 423 for 15 minutes
- [ ] Given a disabled tester, then sign-in gets 403
- [ ] Given a token, when the tester is disabled or 24 hours pass, then the token check refuses it
- [ ] Given each sign-in result, then a `login.success`, `login.failed` (with `reason`) or `login.locked` line is logged, never with the password

## Technical notes

- Compare hashes in constant time
- The signing key is read from Parameter Store and cached in memory

## References

- [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md), [docs/SEQUENCES.md](../docs/SEQUENCES.md), [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md)

## Tests

- Vitest: each criterion with mocked DynamoDB and SSM and a fake clock

## Definition of done

- [ ] Implementation plan written first, with the least code change (CLAUDE.md format)
- [ ] Tests written first and seen failing (red) before the implementation; then all green
- [ ] `npm test` passes; `terraform fmt -check` and `terraform validate` pass; CI green
- [ ] Every acceptance criterion above checked by a test or a recorded manual check (after a deploy)
- [ ] No secret in the repo, Terraform state, logs or a response
- [ ] `docs/` updated if the design changed (and the decisions log in `docs/ARCHITECTURE.md`)
