# BE-11: Admin: choose the model for each AI

| Field | Value |
| --- | --- |
| Epic | Backend for testers |
| Release | Testers |
| Estimate | 1 day |
| Depends on | [BE-04](BE-04-admin-set-the-ai-keys.md), [BE-06](BE-06-ai-proxy-forward-gemini-claude-openai-with-streaming.md) |
| Unblocks | None |
| Status | Planned |

## User story

As the owner, I want to pick the model for Gemini, Claude and ChatGPT from a drop-down in the admin page, so that I can change quality and cost without a new app or a deploy.

## Why

Today the app names the model for each task. Changing it means building the app again and installing it on every tester's device.

## Scope

- One drop-down per AI in the admin page: **Automatic**, or one model from the allowlist (`allowed_models`)
- **Automatic** (the default) keeps today's behaviour: the app picks a model for each task
- A chosen model answers every task of every tester that goes to that AI, from the next request
- `GET /api/models` and `PUT /api/models/{provider}`

## Out of scope

- A different model for each tester or each task
- Changing the allowlist from the admin page (it stays in Terraform)
- Anything shown in the app

## Acceptance criteria

- [ ] Given no choice was made, when the app sends a request, then the model it asked for answers and the request is unchanged
- [ ] Given I chose a model for an AI, when any tester's next request goes to that AI, then the chosen model answers, streamed or not
- [ ] Given I chose a model for one AI, then the other two are not affected
- [ ] Given I choose Automatic again, then the app's own model answers from the next request
- [ ] Given the admin page, then each AI has a drop-down with Automatic and its allowed models, showing the current choice
- [ ] Given a model that isn't on the allowlist, when it is sent to the admin API, then 400 and nothing changes
- [ ] Given I change a model, then `admin.model_changed` is logged, and `ai.request` shows the model that really answered

## Technical notes

- Gemini names the model in the path; Claude and OpenAI in the JSON body
- Claude's `fallbacks` field and `anthropic-beta` header are offered for Sonnet only, so both are dropped when the model is replaced
- A chosen model that later leaves the allowlist counts as Automatic
- Warn in the page: a cheaper model can make grammar checks less accurate

## References

- [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md), [docs/SEQUENCES.md](../docs/SEQUENCES.md), [docs/LOGGING.md](../docs/LOGGING.md)

## Tests

- Vitest: the replaced model for each AI, Automatic, a model no longer allowed; admin routes; the settings item with a mocked DynamoDB
- Terraform test: the allowlist reaches the admin Lambda

## Definition of done

- [ ] Implementation plan written first, with the least code change (CLAUDE.md format)
- [ ] Tests written first and seen failing (red) before the implementation; then all green
- [ ] `npm test` passes; `terraform fmt -check` and `terraform validate` pass; CI green
- [ ] Every acceptance criterion above checked by a test or a recorded manual check (after a deploy)
- [ ] No secret in the repo, Terraform state, logs or a response
- [ ] `docs/` updated if the design changed (and the decisions log in `docs/ARCHITECTURE.md`)
