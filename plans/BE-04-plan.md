# BE-04 Admin: set the AI keys: implementation plan

- **Story:** [BE-04](../stories/BE-04-admin-set-the-ai-keys.md)
- **Status:** Green <!-- Planned → Red → Green → Done (or Blocked) -->
- **Branch:** `main` (local commits; the owner pushes)
- **Planned:** 2026-12-21 · **Done:** —

## 1. Plan (written before any code)

**Approach:** Two admin routes behind the sign-in check: `PUT /api/keys/{provider}` writes `/engapp/keys/{provider}` as a SecureString (created on first save, overwritten after; Terraform never manages it, decided in BE-01), and `GET /api/keys` reports set or not set and when it changed, from `DescribeParameters` metadata only. The admin role may write keys and list their metadata but is explicitly denied reading them. The page gets one password field and Save per provider.

**Reuse:** `createRoute`/`checkAdmin` and the `AdminRoute` shape from BE-03, `jsonBody`, `json`, the audit-line pattern, the page's `api()` and DOM helpers, the AWS-managed `aws/ssm` KMS key (no key policy to write).

**Changes (least possible):**

| File | New / modified | What changes (one line) |
| --- | --- | --- |
| `backend/src/shared/providers.ts` | new | The three provider names and their key parameter names (the proxy uses them in BE-06) |
| `backend/src/admin/keys.ts` | new | `KeyStore` (save, status) on Parameter Store, and the two key routes |
| `backend/src/admin/routes.ts`, `handler.ts` | modified | Hand `/api/keys…` to the key routes; build the Parameter Store key store |
| `backend/src/admin/page.html` | modified | Keys section: provider, set / not set and when, password field, Save |
| `backend/test/helpers.ts` | modified | In-memory `KeyStore` |
| `infra/admin.tf` | modified | Admin role: `PutParameter` on `/engapp/keys/*`, `DescribeParameters`; explicit deny on reading them |
| `docs/SEQUENCES.md`, `docs/DEPLOYMENT.md` | modified | Only if the flow differs from §6 (it shouldn't) |

**Tests to write first:**

| Test file | Test name | Covers |
| --- | --- | --- |
| `backend/test/admin/keys.test.ts` | `saving a Gemini key stores it and the list shows it set with the time` | AC 1 |
| | `the key never appears in a response or a log line` | AC 2 |
| | `an empty, short, too long or spaced key answers 400 with a clear reason` | AC 3 |
| | `an unknown provider answers 404 and stores nothing` | AC 4 |
| | `saving writes an admin.key_saved line with the admin and the provider` | AC 5 |
| | `the key routes need a signed-in admin` | security |
| | `GET /api/keys lists every provider, set or not` | AC 1 |
| `backend/test/admin/keystore.test.ts` | `save writes a SecureString with overwrite at /engapp/keys/<provider>` | AC 1 |
| | `status reads metadata only (DescribeParameters), across pages` | AC 2 |
| `infra/tests/admin.tftest.hcl` | `admin Lambda may write key parameters but never read them` | AC 2, security |

**Edge cases covered:** key with surrounding spaces (trimmed), key with inner whitespace or newline (refused), body not JSON, provider in other case (`Gemini`: 404), method other than GET/PUT, Parameter Store failure (500 with request ID, no key in the log).

**Out of scope (left for other stories):** checking the key with the provider (the app's own key check stays); the proxy reading keys (BE-06).

**Risks / questions:** none.

## 2. Red (tests written, seen failing)

- Date: 2026-12-21
- Command: `cd backend && npm test`; `cd infra && terraform test`
- Failing tests (and why): 16 failed with `not implemented` (typed stubs): every key route and key store test except 8 guards that held already because no key route existed (`the key never appears in a response or a log line`, the six `… answers 404 and stores nothing` cases, `the key routes need a signed-in admin`); the bundle-load test failed too, because the admin entry point called the throwing stub. Terraform `admin_lambda_may_write_key_parameters_but_never_read_them` failed on the missing policy.

## 3. Green (implementation, all tests passing)

- Date: 2026-12-21
- Result: backend 116 passed, 0 failed (12 files); `tsc` clean. Terraform: `fmt -check` clean, `validate` passes, `terraform test` 18 passed (`infra`), 7 passed (`infra/bootstrap`). Secret scan of every file: none.
- Browser check (headless Chrome, real routes and page): three providers listed as not set; key fields are password fields; a short key shows "Paste the whole key…"; Save marks Gemini as set and clears the field; the key appears nowhere on the page. The BE-03 tester run passes again. No script errors, no CSP violations.
- Refactor done: `createRoute` now tries a list of admin routes (testers, keys) instead of one, so the next routes (BE-07 limits) add one entry.

## 4. What actually changed

| File | Planned? | Note |
| --- | --- | --- |
| `backend/src/shared/providers.ts` | yes | |
| `backend/src/admin/keys.ts`, `routes.ts`, `handler.ts`, `page.html` | yes | |
| `backend/test/helpers.ts`, `test/admin/keys.test.ts`, `test/admin/keystore.test.ts` | yes | |
| `backend/test/admin/routes.test.ts`, `test/admin/testers.test.ts` | no | Pass the new required `keys` store |
| `infra/admin.tf`, `tests/admin.tftest.hcl` | yes | |
| `docs/` | no change | The flow matches SEQUENCES.md §6 and the IAM table already |

## 5. Acceptance criteria

| # | Criterion (short) | Proven by |
| --- | --- | --- |
| 1 | Saved Gemini key held encrypted; page shows "set" | tests `saving a Gemini key stores it and the list shows it set with the time`, `save writes a SecureString with overwrite at /engapp/keys/<provider>`, `status reads metadata only…`; browser check |
| 2 | No response, log or state holds a key | tests `the key never appears in a response or a log line`, `a Parameter Store failure answers 500 and the key stays out of the log`; Terraform never manages `/engapp/keys/*` (BE-01) and `admin_lambda_may_write_key_parameters_but_never_read_them` |
| 3 | Empty or short key refused with a clear message | test `a bad key (…) answers 400 with a clear reason` (9 cases); browser check |
| 4 | Unknown provider: 404 | test `… answers 404 and stores nothing` (6 cases) |
| 5 | `admin.key_saved` with admin and provider, never the key | tests `saving writes an admin.key_saved line with the admin and the provider`, `the key never appears…` |

## 6. Notes for later stories

- **BE-06:** read keys with `cachedParameter(keyParameter(provider))`; a missing parameter (`ParameterNotFound`) means "no key saved" → 503. The proxy role needs `ssm:GetParameter` on `/engapp/keys/*` (decryption uses the AWS-managed `aws/ssm` key; no KMS policy needed).
