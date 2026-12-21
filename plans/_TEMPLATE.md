# <ID> <title>: implementation plan

- **Story:** [<ID>](../stories/<story-file>.md)
- **Status:** Planned <!-- Planned → Red → Green → Done (or Blocked) -->
- **Branch:** `<ID>-<short-name>`
- **Planned:** YYYY-MM-DD · **Done:** —

## 1. Plan (written before any code)

**Approach:** 2–4 sentences: the simplest way to meet the acceptance criteria and why it is the least change.

**Reuse:** existing modules and functions used as they are.

**Changes (least possible):**

| File | New / modified | What changes (one line) |
| --- | --- | --- |
| `backend/src/...` or `infra/....tf` | new | … |

**Tests to write first:**

| Test file | Test name | Covers |
| --- | --- | --- |
| `backend/test/....test.ts` | `wrong password gets 401 without saying which part was wrong` | AC 2 |

**Edge cases covered:** only those that apply.

**Out of scope (left for other stories):** …

**Risks / questions:** only if real.

## 2. Red (tests written, seen failing)

- Date: YYYY-MM-DD
- Command: `cd backend && npm test`
- Failing tests (and why: missing behaviour, not a typo or build error):
  - `…`

## 3. Green (implementation, all tests passing)

- Date: YYYY-MM-DD
- Result: N tests passed, 0 failed; `terraform fmt -check` and `validate` pass.
- Refactor done: none / short note (tests re-run green).

## 4. What actually changed

| File | Planned? | Note |
| --- | --- | --- |
| `…` | yes | |

## 5. Acceptance criteria

| # | Criterion (short) | Proven by |
| --- | --- | --- |
| 1 | … | test `…` / manual check after deploy (date) |

## 6. Notes for later stories

Follow-ups, decisions, anything the next story needs. Keep it short.
