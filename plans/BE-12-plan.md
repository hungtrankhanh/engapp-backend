# BE-12 Admin: choose which AIs each tester can use: implementation plan

- **Story:** [BE-12](../stories/BE-12-admin-choose-which-ais-each-tester-can-use.md)
- **Status:** Green <!-- Planned → Red → Green → Done (or Blocked) -->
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

- Date: 2026-12-26
- Command: `cd backend && npm test`, against typed stubs (`setProviders` does nothing, no route, the proxy ignores the ticks)
- Failing tests (and why): 14. In `proxy/providers.test.ts`: the 409, the Gemini-only default, changed ticks, the list header, none ticked, the limit header. In `admin/testers.test.ts`: saving, the list, the four bad bodies. In `shared/testers.test.ts`: `setProviders`, reading the ticks. A ticked Claude or OpenAI, the 404s and `without a good token the list isn't given` passed already.
- Existing test changed, and why: the exact check of the list's `defaults` gained `providers: ["gemini"]`, which this story adds. The proxy fixture ticks all three AIs, as planned.

## 3. Green (implementation, all tests passing)

- Date: 2026-12-26
- Result: backend 241 passed, 0 failed (22 files); `tsc` clean. Terraform: `fmt -check` clean, `terraform test` 25 passed (in a clean copy).
- Browser check (headless Chrome, real routes and page): three boxes labelled per tester, Gemini ticked by default; saving changes one tester only; none ticked stays none; the BE-11 drop-downs still work; no script errors or CSP violations.
- Refactor done: none.

## 4. What actually changed

As planned. Also: `backend/src/shared/log.ts` allows the new log field `providers`; `infra` needed no change.

## 5. Acceptance criteria → proof

| AC | Proof |
| --- | --- |
| 1 | `an AI that isn't ticked answers 409, reaches no provider and isn't counted` |
| 2 | `a ticked claude / openai answers` |
| 3 | `a tester without a choice has Gemini only` |
| 4 | `changed ticks apply to the next request with the same token` |
| 5 | `answers and refusals list the ticked AIs with a key, in the fixed order`, `no AI ticked gives an empty list` |
| 6 | `only the tester's own limit carries x-engapp-limit` |
| 7 | `PUT providers stores them…`, `the list shows each tester's AIs…`, the 409 test's log check; browser check |

## 6. Notes

- Done after the owner deploys it and app BE-13 is installed.
- From the deploy on, testers have Gemini only until the owner ticks more. The app only calls Gemini today, so nobody loses anything.
