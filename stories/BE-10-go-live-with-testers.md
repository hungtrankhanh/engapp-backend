# BE-10: Go live with testers

| Field | Value |
| --- | --- |
| Epic | Backend for testers |
| Release | Testers |
| Estimate | 1 day |
| Depends on | [BE-07](BE-07-per-tester-limits-and-usage.md); app stories BE-08 and BE-09 in the EngApp repository |
| Unblocks | None |
| Status | Blocked |

## User story

As the owner, I want the backend deployed to my AWS account and checked from end to end, so that my testers and I can use online AI in EngApp.

## Why

Every earlier story is proven with mocks; this one proves the real thing once the owner's AWS account is ready.

## Scope

- Fill the placeholders with the owner's values (account, region, bucket, admin email, Cognito prefix); bootstrap applied by the owner; first deploy from the owner's Mac
- Owner's first admin sign-in with MFA; Gemini key saved; one tester created
- `scripts/smoke.sh`: `/health`, sign-in with the test tester, one tiny Gemini call (streamed and not), a wrong password, a model not on the allowlist
- `docs/DEPLOYMENT.md` updated with anything learned; the app's `ModelCatalog` gets the real `ai_proxy_url`

## Out of scope

- A second environment, alarms, a custom domain

## Acceptance criteria

- [ ] Given the owner's values, when the backend is deployed from the Mac, then Terraform applies with no manual step in the AWS console
- [ ] Given the deployed backend, then `scripts/smoke.sh` passes every check
- [ ] Given a tester in the app (EngApp BE-08 and BE-09), when they chat with Mia, then the reply streams through the server and the admin page shows their request count
- [ ] Given a tester is disabled in the admin page, then their next AI call in the app falls back to on-device
- [ ] Given the repository, Terraform state and logs, then none contains an AI key, password or token
- [ ] Given a request ID from the app, when I run the saved query `engapp/one-request`, then I see every line of that request

## Technical notes

- The live smoke calls cost a fraction of a cent; run them only with the owner's go-ahead
- Check the logs for secrets with a search, not by eye

## References

- [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md), [docs/SEQUENCES.md](../docs/SEQUENCES.md)

## Tests

- `scripts/smoke.sh` against the deployed URLs (owner's go-ahead)
- Manual: app on a device through the server; disable a tester and retry

## Definition of done

- [ ] Plan written first; checks listed before running them
- [ ] Every acceptance criterion checked and recorded in the plan with the date
- [ ] No secret in the repository, Terraform state, logs or a response
- [ ] `docs/DEPLOYMENT.md` matches what was done
