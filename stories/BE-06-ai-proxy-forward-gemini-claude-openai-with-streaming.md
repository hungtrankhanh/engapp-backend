# BE-06: AI proxy: forward Gemini, Claude and OpenAI calls with streaming

| Field | Value |
| --- | --- |
| Epic | Backend for testers |
| Release | Testers |
| Estimate | 3 days |
| Depends on | [BE-04](BE-04-admin-set-the-ai-keys.md), [BE-05](BE-05-tester-sign-in-and-tokens.md) |
| Unblocks | BE-07, app BE-09 |
| Status | Planned |

## User story

As a tester, I want my AI requests to reach Gemini, Claude or OpenAI through the server, so that Mia and Check work without my own key.

## Why

This is the backend's main job; keys stay in AWS.

## Scope

- Routes per `docs/ARCHITECTURE.md` §4: `/ai/gemini/…`, `/ai/claude/v1/messages`, `/ai/openai/v1/responses`
- Token check (BE-05); model allowlist from a Terraform variable; request body passed through unchanged
- Adds the provider's auth header (`x-goog-api-key`, `x-api-key` with `anthropic-version`, `Authorization: Bearer`), removes the tester's
- Streams the provider's reply back as it arrives (Function URL response streaming); non-streaming calls return the provider's JSON and status
- Keys read from Parameter Store, cached 5 minutes
- Logs: tester, provider, model, status, duration only; reserved concurrency from a Terraform variable

## Out of scope

- Limits and usage counts (BE-07)
- The app side (BE-09)

## Acceptance criteria

- [ ] Given a valid token, when I send a Gemini streaming request, then the reply arrives in pieces as Gemini sends it
- [ ] Given the same for Claude and OpenAI, then each reaches its provider with the right key header
- [ ] Given a model not on the allowlist or an unknown path, then 404 and nothing is sent to a provider
- [ ] Given no or a bad token, then 401 and nothing is sent to a provider
- [ ] Given a provider error (for example 429 or 500), then the app gets the same status
- [ ] Given no key saved for that provider, then 503 and nothing is sent
- [ ] Given any request, then no body, key or token appears in the logs
- [ ] Given any AI call, then `ai.request` and `ai.response` lines share its request ID and record provider, model, status, the provider's status and request ID, `durationMs` and `firstByteMs`; a refusal logs `ai.refused` with its reason; a broken stream logs `ai.stream_aborted`

## Technical notes

- Timeout 60 s; 6 MB request limit
- No chat text stored

## References

- [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md), [docs/SEQUENCES.md](../docs/SEQUENCES.md), [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md)

## Tests

- Vitest with a stub provider server: streaming pass-through, headers, allowlist, errors, logs
- Manual after deploy (owner's go-ahead, a fraction of a cent): one short Gemini call with `curl`

## Definition of done

- [ ] Implementation plan written first, with the least code change (CLAUDE.md format)
- [ ] Tests written first and seen failing (red) before the implementation; then all green
- [ ] `npm test` passes; `terraform fmt -check` and `terraform validate` pass; CI green
- [ ] Every acceptance criterion above checked by a test or a recorded manual check (after a deploy)
- [ ] No secret in the repo, Terraform state, logs or a response
- [ ] `docs/` updated if the design changed (and the decisions log in `docs/ARCHITECTURE.md`)
