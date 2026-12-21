# BE-04: Admin: set the AI keys

| Field | Value |
| --- | --- |
| Epic | Backend for testers |
| Release | Testers |
| Estimate | 1 day |
| Depends on | [BE-02](BE-02-admin-sign-in-with-cognito-and-admin-page-shell.md) |
| Unblocks | BE-06 |
| Status | Planned |

## User story

As the owner, I want to paste or change the Gemini, Claude and OpenAI keys in the admin page, so that I never put a key in code or the AWS console.

## Why

Keys change (new account, leaked key); changing one must be quick and safe.

## Scope

- The admin Lambda creates `/engapp/keys/gemini`, `/claude`, `/openai` as SecureString on the first save (`PutParameter` with overwrite); Terraform never manages these parameters, so their values can't enter state (decided in BE-01)
- `PUT /api/keys/{provider}` writes the key; the `admin` role may write but not read keys
- `GET /api/keys`: for each provider, set or not set and when it changed (`DescribeParameters`, metadata only)
- Admin page: one field per provider with Save and the set / not set marker

## Out of scope

- Checking the key with the provider (the app's own key check stays in Settings)

## Acceptance criteria

- [ ] Given I save a Gemini key, then `/engapp/keys/gemini` holds it encrypted and the page shows "set"
- [ ] Given any request, then no response, log or Terraform state contains a key
- [ ] Given an empty or very short key, then it is refused with a clear message
- [ ] Given an unknown provider name, then 404
- [ ] Given a key is saved, then an `admin.key_saved` audit line records the admin and the provider, never the key

## Technical notes

- Terraform `lifecycle { ignore_changes = [value] }` on the key parameters
- The proxy picks up a new key within 5 minutes (BE-06)

## References

- [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md), [docs/SEQUENCES.md](../docs/SEQUENCES.md), [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md)

## Tests

- Vitest with a mocked SSM client: write, validation, unknown provider; the key never appears in the response

## Definition of done

- [ ] Implementation plan written first, with the least code change (CLAUDE.md format)
- [ ] Tests written first and seen failing (red) before the implementation; then all green
- [ ] `npm test` passes; `terraform fmt -check` and `terraform validate` pass; CI green
- [ ] Every acceptance criterion above checked by a test or a recorded manual check (after a deploy)
- [ ] No secret in the repo, Terraform state, logs or a response
- [ ] `docs/` updated if the design changed (and the decisions log in `docs/ARCHITECTURE.md`)
