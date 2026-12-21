# BE-07: Per-tester limits and usage

| Field | Value |
| --- | --- |
| Epic | Backend for testers |
| Release | Testers |
| Estimate | 1 day |
| Depends on | [BE-03](BE-03-admin-create-and-manage-testers.md), [BE-06](BE-06-ai-proxy-forward-gemini-claude-openai-with-streaming.md) |
| Unblocks | BE-10, app BE-09 |
| Status | Planned |

## User story

As the owner, I want each tester limited to a number of AI requests per day and per month, and to see their usage, so that the AI bill stays small and fair.

## Why

Without limits one tester or a leaked password could spend the whole AI budget.

## Scope

- Before forwarding, one conditional DynamoDB update adds 1 to `DAY#` and `MONTH#` counts unless a limit is reached (429 with `{reason: "daily" | "monthly"}`)
- Default limits from Terraform variables (300 a day, 3,000 a month); `PUT /api/testers/{name}/limits` overrides per tester
- Admin list shows requests today and this month and the limits; `lastUsedAt` updated

## Out of scope

- Cost-based limits (tokens, dollars)

## Acceptance criteria

- [ ] Given a tester at their daily limit, when they send one more request, then 429 with reason daily and nothing reaches the provider
- [ ] Given a new day, then the daily count starts again
- [ ] Given two requests at the same time at the last allowed slot, then only one is forwarded
- [ ] Given I change a tester's limits in the admin page, then the next request uses them
- [ ] Given the admin list, then it shows each tester's requests today and this month
- [ ] Given a limit is reached, then `ai.refused` is logged with `daily_limit` or `monthly_limit`; a limits change logs `admin.limits_changed`

## Technical notes

- Day and month in UTC
- Usage items expire by TTL

## References

- [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md), [docs/SEQUENCES.md](../docs/SEQUENCES.md), [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md)

## Tests

- Vitest with a mocked DynamoDB: limit reached, new day, race (conditional update), admin limits

## Definition of done

- [ ] Implementation plan written first, with the least code change (CLAUDE.md format)
- [ ] Tests written first and seen failing (red) before the implementation; then all green
- [ ] `npm test` passes; `terraform fmt -check` and `terraform validate` pass; CI green
- [ ] Every acceptance criterion above checked by a test or a recorded manual check (after a deploy)
- [ ] No secret in the repo, Terraform state, logs or a response
- [ ] `docs/` updated if the design changed (and the decisions log in `docs/ARCHITECTURE.md`)
