# Plans

One plan per story, written **before** any code and kept up to date until the story is done. [PROGRESS.md](PROGRESS.md) is the tracker.

- File name: `plans/<ID>-plan.md` (for example `plans/BE-03-plan.md`), copied from [_TEMPLATE.md](_TEMPLATE.md).
- Plans are never deleted; a changed approach gets a short "Revised YYYY-MM-DD" note.

## Plan status

| Status | Meaning |
| --- | --- |
| Not started | No plan yet |
| Planned | Plan written (section 1), waiting for approval or about to start |
| Red | Tests written and seen failing (section 2 filled) |
| Green | Implementation done, all tests passing (section 3 filled) |
| Done | Acceptance criteria all proven (sections 4–5 filled) |
| Blocked | Cannot continue; reason in the plan's Risks / questions |

## Rules

1. Create the plan before tests or code, and update the story's row in `PROGRESS.md` in the same change.
2. Update the plan, its `PROGRESS.md` row and the story file's `Status` at each step: Planned → Red → Green → Done.
3. Section 4 lists the files that really changed; explain any file that was not in the plan.
4. A criterion that needs the real AWS account (a deploy, a live call) is recorded as a manual check with the date; until the account exists the story can be Green, not Done.
