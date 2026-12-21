# BE-04 Admin: set the AI keys: implementation plan

- **Story:** [BE-04](../stories/BE-04-admin-set-the-ai-keys.md)
- **Status:** Planned <!-- Planned → Red → Green → Done (or Blocked) -->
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
