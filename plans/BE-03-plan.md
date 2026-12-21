# BE-03 Admin: create and manage testers: implementation plan

- **Story:** [BE-03](../stories/BE-03-admin-create-and-manage-testers.md)
- **Status:** Planned <!-- Planned → Red → Green → Done (or Blocked) -->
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

- Date: —

## 3. Green (implementation, all tests passing)

- Date: —

## 4. What actually changed

| File | Planned? | Note |
| --- | --- | --- |

## 5. Acceptance criteria

| # | Criterion (short) | Proven by |
| --- | --- | --- |

## 6. Notes for later stories

—
