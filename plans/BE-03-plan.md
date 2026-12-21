# BE-03 Admin: create and manage testers: implementation plan

- **Story:** [BE-03](../stories/BE-03-admin-create-and-manage-testers.md)
- **Status:** Green <!-- Planned → Red → Green → Done (or Blocked) -->
- **Branch:** `main` (local commits; the owner pushes)
- **Planned:** 2026-12-21 · **Done:** —

## 1. Plan (written before any code)

**Approach:** Add the `engapp-testers` DynamoDB table (§5 of the architecture) and the six tester routes to the admin Lambda behind BE-02's sign-in check. Table access sits behind a small `TesterStore` interface in `shared/` because the proxy uses the same records from BE-05 on; password making, hashing and checking go in `shared/passwords.ts` for the same reason. The page gets a testers table, a Create form and one-time password display.

**Reuse:** `createRoute` and `checkAdmin` (BE-02), `serve`/`json`, the logger (`admin`, `target` already allowlisted), `cachedParameter` is not needed, the Lambda module's `environment` map, `module.admin.role_name`, the page's `api()` helper.

**Changes (least possible):**

| File | New / modified | What changes (one line) |
| --- | --- | --- |
| `backend/package.json`, lock | modified | `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb` (approved) |
| `backend/src/shared/passwords.ts` | new | 20-character passwords; scrypt hash with salt and parameters; constant-time check |
| `backend/src/shared/testers.ts` | new | `TesterStore` interface and its DynamoDB version: create (only if new), list, set status, reset password (bumps `tokenVersion`), delete with usage items |
| `backend/src/shared/http.ts` | modified | `jsonBody(request)`: parses a JSON body or reports it as bad |
| `backend/src/admin/testers.ts` | new | The `/api/testers…` routes with validation, one-time passwords and audit lines |
| `backend/src/admin/routes.ts`, `handler.ts` | modified | Hand `/api/testers…` to the tester routes; build the DynamoDB store from `TESTERS_TABLE` |
| `backend/src/admin/page.html` | modified | Testers table (name, status, created, last used), Create, Disable/Enable, Reset password, Delete with confirmation |
| `backend/test/helpers.ts` | modified | In-memory `TesterStore` for route tests (BE-05 and BE-07 reuse it) |
| `infra/data.tf` | new | `engapp-testers` table: on-demand, TTL on `expiresAt`, point-in-time recovery, deletion protection |
| `infra/admin.tf` | modified | `TESTERS_TABLE` variable; admin role may read and write only that table |
| `infra/bootstrap/main.tf` | modified | Apply role may manage `table/engapp-*` |

**Tests to write first:**

| Test file | Test name | Covers |
| --- | --- | --- |
| `backend/test/shared/passwords.test.ts` | `a new password has 20 characters from the unambiguous alphabet, different each time` | scope |
| | `the hash holds scrypt parameters and salt, not the password; the right password matches, a wrong one doesn't` | AC 6 |
| | `a malformed hash never matches` | edge |
| `backend/test/shared/testers.test.ts` | `create writes the profile only if the username is new` | AC 2 |
| | `list returns profiles only, without hashes, across pages` | AC 1, 6 |
| | `reset stores the new hash, bumps tokenVersion and clears the lock` | AC 3 |
| | `delete removes the profile and every usage item` | AC 5 |
| | `status, reset and delete report a missing tester` | edge |
| `backend/test/admin/testers.test.ts` | `create returns the password once and the list shows the tester active` | AC 1, 6 |
| | `creating an existing username answers 409 and changes nothing` | AC 2 |
| | `an invalid username or body answers 400` | edge |
| | `reset returns a new password; the old one no longer matches` | AC 3 |
| | `disable then enable shows the status each time` | AC 4 |
| | `delete removes the tester; a missing tester answers 404` | AC 5 |
| | `no response or log line contains a hash or a plain password except the one-time reply` | AC 6 |
| | `each action writes its audit line with the admin and the tester` | AC 7 |
| | `the tester routes need a signed-in admin` | security |
| `infra/tests/admin.tftest.hcl` | `testers table is on-demand with TTL, recovery and deletion protection` | scope |
| | `admin Lambda may use only the testers table` | security |
| `infra/bootstrap/tests/bootstrap.tftest.hcl` | `apply role may manage only engapp tables` | scope |

**Edge cases covered:** username too short/long or with capitals or spaces, body not JSON or missing `username`, tester names in paths that aren't valid usernames (404), races on create (conditional write), more than one page of scan results, delete of a tester with usage items, unknown sub-path or method (404).

**Out of scope (left for other stories):** limits and usage numbers in the list (BE-07); sign-in from the app (BE-05).

**Risks / questions:** none beyond deploy-time checks.

## 2. Red (tests written, seen failing)

- Date: 2026-12-21
- Command: `cd backend && npm test`; `terraform test` in `infra/` and `infra/bootstrap/`
- Failing tests (and why):
  - Backend: 30 new tests failed with `not implemented` (typed stubs, `tsc` clean): every `passwords`, `testers` store and tester-route test except 9 route guards (the eight `… answers 404` cases and `the tester routes need a signed-in admin`), which already held because no tester route existed yet.
  - Terraform: `testers_table_is_on_demand_with_ttl_recovery_and_deletion_protection` (undeclared table) and bootstrap `apply_role_may_manage_only_engapp_tables` (no `Tables` statement).
- **Bug found and fixed test-first:** the browser check showed the built `admin` bundle could not start ("Dynamic require of node:https is not supported": the AWS SDK is CommonJS inside an ES module bundle). It was in BE-02's build too; the deployed admin Lambda would have failed every request. New test `the admin bundle loads in the Lambda runtime's way and exports a handler` reproduced it (a first version inside Vitest passed wrongly, because Vitest provides `require`; it now loads each bundle in a separate plain Node process), then the esbuild banner fixed it.

## 3. Green (implementation, all tests passing)

- Date: 2026-12-21
- Result: backend 93 passed, 0 failed (10 files); `tsc` clean. Terraform: `fmt -check` clean, `validate` passes, `terraform test` 17 passed (`infra`), 7 passed (`infra/bootstrap`).
- Browser check (headless Chrome over the DevTools protocol, the real admin routes and page with an in-memory store and a stand-in token check): signed-in view shows the email; create shows a 20-character password once and lists `lan` active; a second create shows "lan already exists"; Disable and Enable change the status; Reset shows a new password; Done hides and clears it; Delete empties the list. No script errors, no CSP violations.
- Refactor done: none needed.

## 4. What actually changed

| File | Planned? | Note |
| --- | --- | --- |
| `backend/package.json`, lock | yes | `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb` 3.1194.0 |
| `backend/src/shared/passwords.ts`, `testers.ts` | yes | Delete retries unprocessed batch items (up to 5 tries) |
| `backend/src/shared/http.ts` | yes | `jsonBody` |
| `backend/src/admin/testers.ts`, `routes.ts`, `handler.ts`, `page.html` | yes | Error messages on the page show the server's `reason` and the request ID |
| `backend/test/helpers.ts`, `test/shared/{passwords,testers}.test.ts`, `test/admin/testers.test.ts`, `test/admin/routes.test.ts` | yes | `routes.test.ts` only passes the new required `testers` store |
| `backend/build.mjs`, `test/build.test.ts` | no | The bundle bug above |
| `infra/data.tf`, `admin.tf`, `tests/admin.tftest.hcl` | yes | |
| `infra/bootstrap/main.tf`, `tests/bootstrap.tftest.hcl` | yes | `Tables` statement |
| `docs/ARCHITECTURE.md` | no | Decisions log: table protection, password parameters, bundle `require` |

## 5. Acceptance criteria

| # | Criterion (short) | Proven by |
| --- | --- | --- |
| 1 | Create `lan`: password shown once, listed active | tests `create returns the password once and the list shows the tester active`, `create writes the profile only if the username is new`; browser check |
| 2 | Existing username: clear error, nothing changes | tests `creating an existing username answers 409 and changes nothing`, store `create … only if the username is new`; browser check |
| 3 | Reset: old password stops working, new one shown once | tests `reset returns a new password; the old one no longer matches`, `reset stores the new hash, bumps tokenVersion and clears the lock`; browser check |
| 4 | Disable shows disabled; enable turns it back on | test `disable then enable shows the status each time`; browser check |
| 5 | Delete removes the tester and their usage | tests `delete removes the tester and their usage; a missing tester answers 404`, `delete removes the profile and every usage item`, `delete retries items DynamoDB didn't process` |
| 6 | No hash or plain password in responses or logs except the one-time reply | tests `no response or log line contains a hash or a plain password except the one-time reply`, `list returns profiles only, without hashes, across pages`, `the hash holds scrypt parameters and salt, not the password…` |
| 7 | Audit line with admin and tester for each action | test `each action writes its audit line with the admin and the tester` |

All criteria are proven by tests; Green, not Done, only because the stories are marked Done after the first deploy (plans/README.md).

## 6. Notes for later stories

- **BE-05:** add `get(username)` and the sign-in counters to `TesterStore` and the in-memory store in `test/helpers.ts`; `checkPassword` is ready (constant time, malformed hashes never match).
- **BE-07:** the in-memory store already keeps a `usage` map; `TesterSummary` already carries `dailyLimit`/`monthlyLimit`.
- **Browser check harness:** `scratchpad/pagecheck/` (server + `cdp.mjs` + a scenario file) is a manual tool, not part of the repository; rebuild the server with the same `require` banner.
