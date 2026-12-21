# EPIC-NN: Short title in plain words

| Field | Value |
| --- | --- |
| Epic | |
| Release | Testers |
| Estimate | 1–3 days (split the story if more) |
| Depends on | Story IDs that must be Done first |
| Unblocks | Story IDs waiting on this one |
| Status | To do |

## User story

As a <learner / developer / product owner>, I want <capability>, so that <benefit>.

## Why

One or two sentences linking the story to the product goal.

## Scope

- What will be built

## Out of scope

- What is deliberately left for another story (name it)

## Acceptance criteria

- [ ] Given <context>, when <action>, then <observable result>

## Technical notes

- Constraints from `docs/ARCHITECTURE.md` and `CLAUDE.md`

## References

- `docs/` sections

## Tests

- Vitest unit tests (mocked AWS and providers); manual checks after a deploy

## Definition of done

- [ ] Implementation plan written first, with the least code change (CLAUDE.md format)
- [ ] Tests written first and seen failing (red) before the implementation; then all green
- [ ] `npm test` passes; `terraform fmt -check` and `terraform validate` pass; CI green
- [ ] Every acceptance criterion above checked by a test or a recorded manual check (after a deploy)
- [ ] No secret in the repository, Terraform state, logs or a response
- [ ] `docs/` updated if the design changed (and the decisions log in `docs/ARCHITECTURE.md`)
