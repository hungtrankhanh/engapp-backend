# BE-11 Admin: choose the model for each AI: implementation plan

- **Story:** [BE-11](../stories/BE-11-admin-choose-the-model-for-each-ai.md)
- **Status:** Planned <!-- Planned → Red → Green → Done (or Blocked) -->
- **Branch:** `main` (local commits; the owner pushes)
- **Planned:** 2026-12-26 · **Done:** —

## 1. Plan (written before any code)

**Approach:** the choices are one item in the existing table, `SETTINGS` / `MODELS`, with one attribute per AI; no attribute means Automatic. After the existing checks the proxy reads it and, when a choice exists and is still on the allowlist, puts that model in the Gemini path or the Claude or OpenAI body before forwarding. The admin Lambda gets the same allowlist and two small routes, and each AI's row in the page gets a drop-down. Both roles already may read and update this table, so no permission changes.

**Reuse:** the testers table and its IAM policies, `allowed_models`, `aiRoute`'s checks and logs, the `AdminRoute` pattern and audit line of `keys.ts`, the page's `api`, `cell` and key rows.

**Changes (least possible):**

| File | New / modified | What changes (one line) |
| --- | --- | --- |
| `backend/src/shared/models.ts` | new | `ModelStore` (read, choose) over DynamoDB; the allowlist from the environment, moved from the proxy's handler |
| `backend/src/proxy/ai.ts`, `handler.ts` | modified | Replace the model after the checks; pass the store |
| `backend/src/admin/models.ts` | new | `GET /api/models`, `PUT /api/models/{provider}` |
| `backend/src/admin/routes.ts`, `handler.ts`, `page.html` | modified | Add the routes; a Model column with a drop-down and Save |
| `backend/test/helpers.ts`, `test/proxy/fixtures.ts` | modified | In-memory model store |
| `infra/admin.tf` | modified | `ALLOWED_MODELS` for the admin Lambda |
| `docs/ARCHITECTURE.md`, `docs/LOGGING.md` | modified | Routes, the settings item, the decision, `admin.model_changed` |

**Tests to write first:**

| Test file | Test name | Covers |
| --- | --- | --- |
| `backend/test/proxy/models.test.ts` | `the chosen Gemini model replaces the one in the path, streamed or not` | AC 2 |
| | `the chosen claude / openai model replaces the one in the body, and the rest stays` | AC 2 |
| | `a replaced Claude model drops fallbacks and the beta header` | edge |
| | `a choice for one AI leaves the others alone` | AC 3 |
| | `Automatic again uses the app's model from the next request` | AC 1, 4 |
| | `a chosen model no longer allowed counts as Automatic` | edge |
| | `ai.request logs the model that answers` | AC 7 |
| `backend/test/proxy/ai.test.ts` (existing) | `… gets the body unchanged …` | AC 1 |
| `backend/test/shared/models.test.ts` | `reads the choices`, `choosing sets the attribute; Automatic removes it` | AC 2, 4 |
| `backend/test/admin/models.test.ts` | `GET lists each AI's models and the choice` | AC 5 |
| | `PUT saves a choice, or Automatic, and logs admin.model_changed` | AC 4, 7 |
| | `a model not on the allowlist answers 400 and changes nothing` | AC 6 |
| | `unknown providers and methods answer 404; no sign-in 401` | edge |
| `infra/tests/admin.tftest.hcl` | `admin_gets_the_model_allowlist` | scope |

The drop-down itself is checked in a headless browser with the real page and routes (AC 5).

**Edge cases covered:** nothing chosen yet (no item), a choice removed from the allowlist, choosing the model the app already asked for (body unchanged), an AI with an empty allowlist (Automatic only).

**Out of scope (left for other stories):** a model per tester or task.

**Risks / questions:** one cheap model for every task can lower Check's quality; the page says so. The app's request settings (effort, token limit) stay those of the model it asked for.

## 2. Red (tests written, seen failing)

## 3. Green (implementation, all tests passing)

## 4. What actually changed

## 5. Acceptance criteria → proof

## 6. Notes
