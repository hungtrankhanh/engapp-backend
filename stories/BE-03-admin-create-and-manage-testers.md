# BE-03: Admin: create and manage testers

| Field | Value |
| --- | --- |
| Epic | Backend for testers |
| Release | Testers |
| Estimate | 2 days |
| Depends on | [BE-02](BE-02-admin-sign-in-with-cognito-and-admin-page-shell.md) |
| Unblocks | BE-05 BE-07 |
| Status | Planned |

## User story

As the owner, I want to create testers and give each a username and password, so that I decide who can use online AI in EngApp.

## Why

Testers need an account before they can sign in from the app.

## Scope

- DynamoDB table `engapp-testers` (on-demand, TTL on usage items) per `docs/ARCHITECTURE.md` §5
- `GET /api/testers`, `POST /api/testers`, `POST …/disable`, `…/enable`, `…/reset-password`, `DELETE /api/testers/{name}`
- New and reset passwords: 20 random characters, stored as scrypt hashes, shown once
- Admin page: testers list (name, status, created, last used), Create, Disable or Enable, Reset password, Delete with a confirmation

## Out of scope

- Limits and usage numbers (BE-07)
- Sign-in from the app (BE-05)

## Acceptance criteria

- [ ] Given I create tester `lan`, then the page shows a password once and the list shows `lan` as active
- [ ] Given a username that exists, when I create it again, then I get a clear error and nothing changes
- [ ] Given I reset `lan`'s password, then the old one stops working and the new one is shown once
- [ ] Given I disable `lan`, then the list shows disabled; enabling turns it back on
- [ ] Given I delete `lan`, then the tester and their usage items are gone
- [ ] Given any tester, then no response or log contains a password hash or a plain password except the one-time reply
- [ ] Given any of these actions, then an audit log line (`admin.tester_created`, `…_disabled`, `…_enabled`, `admin.password_reset`, `admin.tester_deleted`) records the admin and the tester

## Technical notes

- Username: 3–32 lower-case letters, digits, `-` or `_`
- Only `admin` may write the table (IAM)

## References

- [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md), [docs/SEQUENCES.md](../docs/SEQUENCES.md), [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md)

## Tests

- Vitest with a mocked DynamoDB: each action and its errors; the hash is never returned
- Manual: create a tester on the deployed page

## Definition of done

- [ ] Implementation plan written first, with the least code change (CLAUDE.md format)
- [ ] Tests written first and seen failing (red) before the implementation; then all green
- [ ] `npm test` passes; `terraform fmt -check` and `terraform validate` pass; CI green
- [ ] Every acceptance criterion above checked by a test or a recorded manual check (after a deploy)
- [ ] No secret in the repo, Terraform state, logs or a response
- [ ] `docs/` updated if the design changed (and the decisions log in `docs/ARCHITECTURE.md`)
