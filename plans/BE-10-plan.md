# BE-10 Go live with testers: implementation plan

- **Story:** [BE-10](../stories/BE-10-go-live-with-testers.md)
- **Status:** Blocked <!-- Planned → Red → Green → Done (or Blocked) -->
- **Branch:** `main` (local commits; the owner pushes)
- **Planned:** 2026-12-21 · **Done:** —

**Blocked on:** the owner's AWS account and values (account ID, state bucket name, admin email, Cognito domain prefix), and the bootstrap applied from the Mac (docs/DEPLOYMENT.md §2). Criteria 3 and 4 also wait for the app stories BE-08 and BE-09 in the EngApp repository.

> Revised 2026-12-25: deploys run from the owner's Mac; the GitHub OIDC provider, deploy roles and `deploy.yml` were removed (decisions log in `docs/ARCHITECTURE.md`).

## 1. Plan (written before any code)

**Approach:** everything that can be prepared without the account is done now: `scripts/smoke.sh` and the deploy guide's after-the-first-deploy steps. The rest is the owner's go-live run, recorded here when it happens: fill the placeholders, apply the bootstrap, deploy from the Mac, first admin sign-in, save the Gemini key, create the tester `smoke`, run the smoke script, search the logs for secrets.

**Reuse:** the `/health` check (docs/DEPLOYMENT.md §3), the saved query `engapp/one-request` (BE-01), the request IDs every response carries.

**Changes (least possible):**

| File | New / modified | What changes (one line) |
| --- | --- | --- |
| `scripts/smoke.sh` | new | Health, wrong password, sign-in, model refused, Gemini plain and streamed; PASS/FAIL with request IDs; never prints a secret |
| `docs/DEPLOYMENT.md` | modified | How to run the smoke check and search the logs for secrets |

**Tests to write first:** the script is itself the test of the deployed system. Before the account exists it was run against a local copy of the real proxy (real routes, real streaming over HTTP, in-memory testers, a stub Gemini): all six checks pass; with a wrong password it stops at sign-in and exits 1.

**Edge cases covered:** the token is kept in a temporary file (mode 600, deleted on exit) and sent with `curl -H @file`, so it never appears in the terminal or the process list; the password is asked for hidden; request IDs are unique per run.

**Out of scope (left for other stories):** a second environment, alarms, a custom domain.

**Risks / questions:** none until the go-live run.

## 2. Red (tests written, seen failing)

- Date: 2026-12-21
- Local run with a wrong password: `sign in` FAIL (401), exit 1, as intended.

## 3. Green (implementation, all tests passing)

- Date: — (after the go-live run)
- Local rehearsal 2026-12-21: 6 of 6 checks pass against the local copy; its log lines held no password or token.

## 4. What actually changed

| File | Planned? | Note |
| --- | --- | --- |
| `scripts/smoke.sh`, `docs/DEPLOYMENT.md` | yes | |

## 5. Acceptance criteria

| # | Criterion (short) | Proven by |
| --- | --- | --- |
| 1 | deploy from the Mac with no console step | go-live run (to record) |
| 2 | `scripts/smoke.sh` passes | go-live run (to record); local rehearsal passed |
| 3 | Mia streams through the server; admin shows the count | go-live run with EngApp BE-08 and BE-09 (to record) |
| 4 | Disabled tester falls back to on-device | go-live run with EngApp BE-09 (to record) |
| 5 | No key, password or token in the repo, state or logs | go-live run: log search and a state search (to record) |
| 6 | `engapp/one-request` shows every line of a request | go-live run with a request ID from the smoke script (to record) |

## 6. Notes for later stories

—
