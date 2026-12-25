# BE-12: Admin: choose which AIs each tester can use

| Field | Value |
| --- | --- |
| Epic | Backend for testers |
| Release | Testers |
| Estimate | 1 day |
| Depends on | [BE-03](BE-03-admin-create-and-manage-testers.md), [BE-07](BE-07-per-tester-limits-and-usage.md) |
| Unblocks | app BE-13 |
| Status | Planned |

## User story

As the owner, I want to tick Gemini, Claude and ChatGPT for each tester, so that I decide who uses which AI and what it costs me.

## Why

The three AIs have different prices and quality. Today every tester with a token may call all three.

## Scope

- Three checkboxes per tester in the admin page; `PUT /api/testers/{name}/providers` `{providers: [...]}`
- The proxy refuses an AI that isn't ticked, from the tester's next request
- Testers without a choice, including all existing ones, have Gemini only
- Every AI answer tells the app which AIs it may use, in the order Gemini, Claude, ChatGPT, leaving out those without a saved key; the app follows it silently (app BE-13)
- The tester's own limit is marked, so the app can tell it from a provider's "too many requests"

## Out of scope

- Choosing the order for each tester
- The app's side (BE-13 in the EngApp repository). Until it is installed, a tester without Gemini gets on-device AI

## Acceptance criteria

- [ ] Given a tester with only Claude ticked, when the app calls Gemini, then 409 `provider_not_allowed`, nothing reaches Gemini and the request isn't counted
- [ ] Given a tester with Claude ticked, when the app calls Claude, then Claude answers
- [ ] Given a tester created before this story, then only Gemini works for them
- [ ] Given I change the ticks, then the tester's next request follows them, without a new sign-in
- [ ] Given Gemini and Claude are ticked and both have keys, then every AI answer carries `x-engapp-ai: gemini,claude`; an AI without a saved key is left out; with none it is empty
- [ ] Given the tester is over their own limit, then the 429 carries `x-engapp-limit`; a provider's own 429 doesn't
- [ ] Given the admin list, then it shows each tester's ticks; a change logs `admin.providers_changed` and a refusal logs `ai.refused` with `provider_not_allowed`

## Technical notes

- 409, not 403: the app treats 403 as "tester disabled" and signs out
- The header is sent on every AI answer after the token check, so changes reach the app without polling

## References

- [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md), [docs/SEQUENCES.md](../docs/SEQUENCES.md), [docs/LOGGING.md](../docs/LOGGING.md)

## Tests

- Vitest: refusal, default, change without a new sign-in, header with and without keys, limit header, admin route and list, store

## Definition of done

- [ ] Implementation plan written first, with the least code change (CLAUDE.md format)
- [ ] Tests written first and seen failing (red) before the implementation; then all green
- [ ] `npm test` passes; `terraform fmt -check` and `terraform validate` pass; CI green
- [ ] Every acceptance criterion above checked by a test or a recorded manual check (after a deploy)
- [ ] No secret in the repo, Terraform state, logs or a response
- [ ] `docs/` updated if the design changed (and the decisions log in `docs/ARCHITECTURE.md`)
