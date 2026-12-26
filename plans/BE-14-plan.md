# BE-14 Admin: set each tester's password: implementation plan

- **Story:** [BE-14](../stories/BE-14-admin-set-each-testers-password.md)
- **Status:** Green <!-- Planned → Red → Green → Done (or Blocked) -->
- **Branch:** `main` (local commits; the owner pushes)
- **Planned:** 2026-12-26 · **Done:** —

## 1. Plan (written before any code)

**Approach:** the create and reset-password routes take the password from the body instead of making one, check it against one rule, and answer without it. The generator and the page's "shown only now" box go away, as the owner already knows the password. The page gets a password field in the create form and a small `<dialog>` for a change.

**Reuse:** `hashPassword`, `TesterStore.create` and `resetPassword` (which already ends old tokens), the audit events, the page's `api`.

**Changes (least possible):**

| File | New / modified | What changes (one line) |
| --- | --- | --- |
| `backend/src/shared/passwords.ts` | modified | `validPassword` replaces `newPassword` |
| `backend/src/admin/testers.ts` | modified | Both routes read and check `password`; it is no longer in the reply |
| `backend/src/admin/page.html` | modified | Password field, change dialog; the one-time box removed |
| `docs/ARCHITECTURE.md`, `SEQUENCES.md`, `CODE-GUIDE.md`, `CODE-SEQUENCES.md` | modified | The two routes, the rule, the decision |

**Tests to write first:**

| Test file | Test name | Covers |
| --- | --- | --- |
| `backend/test/shared/passwords.test.ts` | `a password has 8 to 64 keyboard characters without spaces or accents` | AC 3 |
| `backend/test/admin/testers.test.ts` | `create stores the hash of the given password and the list shows the tester active` | AC 1 |
| | `changing the password: the new one matches, the old one doesn't, and old tokens end` | AC 2 |
| | `a password that is … answers 400 and changes nothing` | AC 3 |
| | `no response or log line contains a hash or a password` | AC 4 |

Signing in with a stored password is covered by BE-05's tests. Cancel (AC 5) and the form are checked in a headless browser.

**Existing tests that change:** the ones that created a tester without a password now send one; the two that expected a generated password in the reply now expect none. The generator's own test goes with the generator.

**Edge cases covered:** exactly 8 and 64 characters, a password with symbols, a change for an unknown tester (404).

**Out of scope (left for other stories):** testers changing their own password.

**Risks / questions:** a chosen password is weaker than a random one; the lock after 5 wrong tries limits guessing.

## 2. Red (tests written, seen failing)

- Date: 2026-12-26
- Command: `cd backend && npm test`, with a stubbed rule that accepts nothing and the old routes
- Failing tests (and why): 9: the rule, creating with a given password, changing it, and the six bad passwords (the old routes ignored the body and made their own).
- `no response or log line contains a hash or a password` passed already, because the given passwords were never used.

## 3. Green (implementation, all tests passing)

- Date: 2026-12-26
- Result: backend 247 passed, 0 failed (22 files); `tsc` clean. `infra` is unchanged, so Terraform's tests were not run again.
- Browser check (headless Chrome, real routes and page): a short or accented password isn't sent; creating with symbols works and clears the fields; the note doesn't show the password; Cancel changes nothing; a change closes the window and says so; no script errors or CSP violations.
- `scripts/smoke.sh`: its JSON was parsed back correctly for a password with a quote and a backslash; the script itself was not run against the server.
- Refactor done: none.

## 4. What actually changed

As planned. Also: `scripts/smoke.sh` escapes the password in its JSON, which symbols made necessary; `docs/DEPLOYMENT.md` and a comment in `proxy/authorize.ts` use the new button's name.

## 5. Acceptance criteria → proof

| AC | Proof |
| --- | --- |
| 1 | `create stores the hash of the given password…`; signing in against a stored hash: BE-05's login tests |
| 2 | `changing the password: the new one matches, the old one doesn't, and old tokens end`; BE-05's `revoked` test |
| 3 | `a password that is … answers 400 and changes nothing`, `a password has 8 to 64 keyboard characters…` |
| 4 | `no response or log line contains a hash or a password` |
| 5 | Browser check |

## 6. Notes

- Done after the owner deploys it and a tester signs in with a chosen password.
- Existing testers keep their passwords until the owner changes them.
