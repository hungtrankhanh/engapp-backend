# BE-12 Admin: choose which AIs each tester can use: implementation plan

- **Story:** [BE-12](../stories/BE-12-admin-choose-which-ais-each-tester-can-use.md)
- **Status:** Planned <!-- Planned → Red → Green → Done (or Blocked) -->
- **Branch:** `main` (local commits; the owner pushes)
- **Planned:** 2026-12-26 · **Done:** —

## 1. Plan (written before any code)

**Approach:** the tester's profile gets an optional `providers` list; absent means Gemini only. The proxy already reads the profile on every call, so one check after the token refuses an unticked AI with 409, and changes apply at once. Every AI answer after the token check carries `x-engapp-ai`, the ticked AIs with a saved key in the fixed order, so the app learns of a change from the answer itself, with no new route and no polling. The limit's 429 also carries `x-engapp-limit`.

**Reuse:** `authorizeTester`'s fresh profile, `providers` (already in the fixed order), the cached key readers, `TesterStore` and its `update`, the `limits` route as the pattern, the testers table in the page.

**Changes (least possible):**

| File | New / modified | What changes (one line) |
| --- | --- | --- |
| `backend/src/shared/providers.ts` | modified | `providersFor(tester)` and `parseProviders(body)` |
| `backend/src/shared/testers.ts` | modified | `providers` on the profile and list; `setProviders` |
| `backend/src/proxy/ai.ts` | modified | 409 for an unticked AI; the two headers |
| `backend/src/admin/testers.ts`, `page.html` | modified | `PUT …/providers`; three checkboxes and Save per tester |
| `backend/test/helpers.ts` | modified | In-memory store keeps `providers` |
| `docs/ARCHITECTURE.md`, `docs/LOGGING.md` | modified | Route, attribute, 409, headers, the decision, log events |

**Tests to write first:**

| Test file | Test name | Covers |
| --- | --- | --- |
| `backend/test/proxy/providers.test.ts` | `an AI that isn't ticked answers 409, reaches no provider and isn't counted` | AC 1, 7 |
| | `a ticked Claude or OpenAI answers` | AC 2 |
| | `a tester without a choice has Gemini only` | AC 3 |
| | `changed ticks apply to the next request with the same token` | AC 4 |
| | `answers and refusals list the ticked AIs with a key, in the fixed order` | AC 5 |
| | `no AI ticked gives an empty list` | AC 5, edge |
| | `only the tester's own limit carries x-engapp-limit` | AC 6 |
| `backend/test/shared/testers.test.ts` | `setProviders stores the ticks` | AC 4 |
| `backend/test/admin/testers.test.ts` | `PUT providers stores them in the fixed order and logs admin.providers_changed` | AC 7 |
| | `bad providers answer 400; an unknown tester 404` | edge |
| | `the list shows each tester's AIs, Gemini when never set` | AC 3, 7 |

The checkboxes are checked in a headless browser with the real page and routes (AC 7).

**Edge cases covered:** none ticked (409 for every AI), the same AI twice in the list (kept once), unknown names (400), a ticked AI without a key (503 as today, left out of the header).

**Existing tests that change:** the proxy fixture gives its testers all three AIs, because the existing forwarding tests call all three. No check is weakened; the Gemini-only default has its own test.

**Out of scope (left for other stories):** the order per tester; the app (BE-13).

**Risks / questions:** a key lookup for a ticked AI with no saved key isn't cached, so it adds one short Parameter Store call; fine for a few testers.

## 2. Red (tests written, seen failing)

## 3. Green (implementation, all tests passing)

## 4. What actually changed

## 5. Acceptance criteria → proof

## 6. Notes
