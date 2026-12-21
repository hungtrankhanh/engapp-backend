# EngApp backend: rules for AI coding agents

This repository holds the testers' backend for EngApp. The design is `docs/BACKEND.md` in the EngApp app repository (`../EngApp/docs/BACKEND.md` on the owner's Mac); the stories are `stories/13-backend/` there, and their plans and status live in that repository's `plans/` and `plans/PROGRESS.md`.

- Work one story at a time, in the order of `stories/BACKLOG.md` (Backend section): plan first, then tests that fail (red), then the least code that passes (green), then tidy.
- Every AWS resource is in Terraform under `infra/`. Never create or change anything in the AWS console.
- Secrets (AI keys, the token-signing key, passwords) never go in this repository, Terraform state, logs or responses. AI keys live only in Parameter Store.
- Tests: Vitest with mocked AWS SDK clients and a stub AI provider. No live AWS or live AI calls in tests; a live smoke check only with the owner's go-ahead.
- Least privilege IAM per Lambda; no new package or Terraform provider without the owner's approval.
- Commit messages: no Co-Authored-By or "Generated with" lines.
