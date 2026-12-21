# BE-07 Per-tester limits and usage: implementation plan

- **Story:** [BE-07](../stories/BE-07-per-tester-limits-and-usage.md)
- **Status:** Green <!-- Planned → Red → Green → Done (or Blocked) -->
- **Branch:** `main` (local commits; the owner pushes)
- **Planned:** 2026-12-21 · **Done:** —

## 1. Plan (written before any code)

**Approach:** right before forwarding, the proxy calls one new store method, `countRequest`. It is a single DynamoDB transaction of three updates: add 1 to `DAY#<UTC day>` unless it has reached the daily limit, add 1 to `MONTH#<UTC month>` unless it has reached the monthly limit, and set `lastUsedAt` on the profile. Either all three happen or none, so two calls at the last free slot can't both pass. A cancelled transaction says which condition failed, which becomes 429 `daily` or `monthly`. The effective limits are the tester's own (`dailyLimit`, `monthlyLimit` on the profile) or the Terraform defaults. The admin list reads today's and this month's counts in the same scan it already does, and `PUT /api/testers/{name}/limits` sets a tester's own limits.

**Reuse:** `TesterStore` and the in-memory store, `aiRoute` (BE-06), `testerRoutes` and the admin page table (BE-03), the `ai.refused` and audit log lines, the table's TTL on `expiresAt` (BE-03).

**Changes (least possible):**

| File | New / modified | What changes (one line) |
| --- | --- | --- |
| `backend/src/shared/limits.ts` | new | `Limits`, UTC day and month keys with expiry, the effective limits, limits body check |
| `backend/src/shared/testers.ts` | modified | `countRequest`, `setLimits`; `list(now)` adds `requestsToday`, `requestsThisMonth` |
| `backend/src/proxy/ai.ts`, `handler.ts` | modified | Count before forwarding; 429 with reason; defaults from the environment |
| `backend/src/admin/testers.ts`, `routes.ts`, `handler.ts`, `page.html` | modified | `PUT …/limits`; list with defaults; usage and limits columns with a Save form |
| `backend/test/helpers.ts` | modified | In-memory store counts and limits |
| `infra/variables.tf`, `main.tf`, `admin.tf` | modified | `default_daily_limit` (300), `default_monthly_limit` (3,000) to both Lambdas |
| `docs/ARCHITECTURE.md`, `SEQUENCES.md` | modified | The transaction, the 429 body, the order (count after the key check, so a missing key never uses quota) |

**Tests to write first:**

| Test file | Test name | Covers |
| --- | --- | --- |
| `backend/test/shared/limits.test.ts` | `days and months are UTC, with usage expiring 40 and 400 days later` | tech notes |
| | `a tester's own limits win over the defaults` | AC 4 |
| `backend/test/shared/testers.test.ts` | `countRequest adds to the day and month only under both limits, and sets lastUsedAt, in one transaction` | AC 1, 3 |
| | `countRequest reports which limit stopped it` | AC 1 |
| | `countRequest retries a transaction conflict, then gives up` | AC 3, edge |
| | `a limit of 0 stops every request without writing` | edge |
| | `setLimits stores a tester's own limits` | AC 4 |
| | `list adds today's and this month's requests` | AC 5 |
| `backend/test/proxy/limits.test.ts` | `at the daily limit, one more request gets 429 daily and nothing reaches the provider` | AC 1 |
| | `at the monthly limit, 429 monthly` | AC 1 |
| | `a new UTC day starts the daily count again` | AC 2 |
| | `two requests at once at the last allowed slot: only one is forwarded` | AC 3 |
| | `changed limits apply to the next request` | AC 4 |
| | `refused calls (no token, model not allowed, no key) are not counted` | edge |
| | `a reached limit logs ai.refused with daily_limit or monthly_limit` | AC 6 |
| `backend/test/admin/testers.test.ts` | `PUT limits stores them and logs admin.limits_changed` | AC 4, 6 |
| | `bad limits answer 400; an unknown tester 404` | edge |
| | `the list shows requests today and this month, own limits and the defaults` | AC 5 |
| `infra/tests/admin.tftest.hcl` | `default limits reach both Lambdas` | scope |

**Edge cases covered:** limit 0 (a tester paused without disabling), the last second of a UTC day, a tester deleted between the token check and the count (401 `revoked`), limits that aren't whole numbers or are over 1,000,000 (400).

**Out of scope (left for other stories):** cost-based limits (tokens, dollars); the app's "limit reached" notice (EngApp BE-09).

**Risks / questions:** none.

## 2. Red (tests written, seen failing)

- Date: 2026-12-21
- Command: `cd backend && npm test`; `cd infra && terraform test`
- Failing tests (and why): 29 failed against typed stubs (`not built`): all `limits.test.ts` cases, the store's `countRequest`, `setLimits` and new `list` tests, 8 of the 9 proxy limit tests (no count, so no 429), the 3 new admin tests, and 2 existing admin tests whose list now carries the usage counts. `refused calls … are not counted` passed already and says nothing yet (nothing was counted). Terraform: `default_limits_reach_both_lambdas` failed (no variables).
- Existing tests changed, and why: the store's `list` test was rewritten (the scan now reads usage items too, and `list` takes the time); two admin list expectations gained `requestsToday: 0, requestsThisMonth: 0`. Both follow the story's scope; no check was weakened.

## 3. Green (implementation, all tests passing)

- Date: 2026-12-21
- Result: backend 200 passed, 0 failed (18 files); `tsc` clean. Terraform: `fmt -check` clean, `validate` passes, `terraform test` 24 passed (`infra`), 7 passed (`infra/bootstrap`). Secret scan: none.
- Browser check (headless Chrome, real routes and page): usage columns show `0 / 300` and `0 / 3000` from the defaults; the limit fields are labelled per tester; saving 100 and 1,000 updates both columns; a bad limit shows the server's reason. The BE-03 tester and BE-04 key runs pass again. No script errors, no CSP violations.
- Refactor done: both Lambdas read the defaults through one `defaultLimits()` (with its own test).

## 4. What actually changed

| File | Planned? | Note |
| --- | --- | --- |
| `backend/src/shared/limits.ts`, `testers.ts` | yes | |
| `backend/src/proxy/ai.ts`, `handler.ts` | yes | |
| `backend/src/admin/testers.ts`, `routes.ts`, `handler.ts`, `page.html` | yes | |
| `backend/test/helpers.ts`, `test/shared/{limits,testers}.test.ts`, `test/proxy/limits.test.ts`, `test/admin/testers.test.ts` | yes | |
| `backend/test/proxy/fixtures.ts` | no | Default limits of 3 a day for the proxy tests |
| `infra/variables.tf`, `main.tf`, `admin.tf`, `terraform.tfvars.example`, `tests/admin.tftest.hcl` | yes | |
| `docs/ARCHITECTURE.md`, `SEQUENCES.md`, `DEPLOYMENT.md` | yes | |

## 5. Acceptance criteria

| # | Criterion (short) | Proven by |
| --- | --- | --- |
| 1 | At the daily limit: 429 daily, nothing forwarded | tests `at the daily limit, one more request gets 429 daily…`, `at the monthly limit, 429 monthly`, `countRequest reports which limit stopped it…` |
| 2 | A new day starts the daily count again | tests `a new UTC day starts the daily count again`, `days and months are UTC…` |
| 3 | Two at once at the last slot: only one forwarded | tests `two requests at once at the last allowed slot…` (route), `countRequest adds … in one transaction` (the conditions), `countRequest retries a transaction conflict, then gives up` |
| 4 | Changed limits apply to the next request | tests `changed limits apply to the next request`, `PUT limits stores them…`, `a tester's own limits win over the defaults` |
| 5 | Admin list shows today's and this month's requests | tests `the list shows requests today and this month…`, `list returns profiles with today's and this month's requests…`; browser check |
| 6 | `ai.refused` with `daily_limit`/`monthly_limit`; `admin.limits_changed` | tests `a reached limit logs ai.refused…`, `PUT limits stores them and logs admin.limits_changed` |

Checked on the first deploy (BE-10): the transaction's conditions against the real table.

## 6. Notes for later stories

- **App BE-09:** 429 with `reason` `daily` or `monthly` means "use on-device until tomorrow / next month"; other 4xx are not limits.
