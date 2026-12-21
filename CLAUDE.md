# EngApp backend: rules for AI coding agents

This repository is the AWS backend for the EngApp iPhone and iPad app: an AI proxy for testers and a small admin page. Read these before changing anything:

- `docs/ARCHITECTURE.md`: components, IAM, API, data model, security, tools, decisions log
- `docs/SEQUENCES.md`: every flow step by step
- `docs/DEPLOYMENT.md`: bootstrap, deploys, operations
- `docs/LOGGING.md`: log format, events, request IDs, saved queries
- `stories/BACKLOG.md`: the stories in build order. Work one story at a time; build only its Scope and prove its Acceptance criteria
- `plans/`: one plan per story and `plans/PROGRESS.md` (rules in `plans/README.md`)

The app is a separate repository (EngApp, on the owner's Mac at `../EngApp`). App-side stories BE-08 and BE-09 live there.

## How every story is built

1. **Plan** with the least change: copy `plans/_TEMPLATE.md` to `plans/<ID>-plan.md`, fill section 1, set the story's row in `plans/PROGRESS.md` to Planned. Wait for the owner's approval when working interactively.
2. **Red:** write the tests first, run them, see them fail because the behaviour is missing (not a typo or build error).
3. **Green, then refactor:** the least code that makes the tests pass; run everything again; tidy without changing behaviour; run again.
4. **Done:** fill sections 4–6, set Done in the plan, `PROGRESS.md`, the story file and `stories/BACKLOG.md`.

A criterion that needs the real AWS account is a recorded manual check; until then the story is Green, not Done.

## Simplest solution

- Reuse before adding: shared code lives once in `backend/src/shared/` (config, Parameter Store cache, testers store, password, token, log, HTTP helpers). Never copy logic between `proxy/` and `admin/`.
- Change the fewest files; no speculative options, parameters or abstractions; no drive-by refactors.
- If a story grows past about 10 files or 3 days, propose a split instead.

## Infrastructure

- Every AWS resource is Terraform in `infra/`. Never create, change or delete anything in the AWS console, and never ask the owner to.
- One environment. Region, account, repository, admin email and similar values are variables; real `*.tfvars` are never committed, only `*.tfvars.example`.
- Pin Terraform (1.11+) and provider versions. `terraform fmt` and `terraform validate` must pass.
- Least-privilege IAM per Lambda, as in `docs/ARCHITECTURE.md` §3. Widening a role is an architecture decision: log it.
- Don't run `terraform apply` or `destroy` against the owner's account unless the owner asks in this session; plans are fine once the account exists.

## Security rules

- Secrets (AI keys, the token-signing key, passwords, tokens) never go in this repository, Terraform state, logs, test fixtures or a response. AI keys live only in Parameter Store; Terraform never manages their parameters (the admin Lambda creates them), and the `ai-proxy` creates the token-signing key on first use.
- Log only through `backend/src/shared/log.ts`: structured JSON, one `requestId` per request (returned as `x-request-id`), only the allowlisted fields and the events in `docs/LOGGING.md`. Every new path or failure gets an event with a `reason` code; every admin change gets an audit event. Never log bodies, passwords, hashes, tokens, keys or the `Authorization` header.
- Tester passwords: scrypt hashes, constant-time comparison, the same error for a wrong username and a wrong password.
- Every admin `/api` call verifies the Cognito access token; every proxy `/ai` call verifies the tester token, the tester's status and `tokenVersion`.
- Only allowlisted models are forwarded. Request bodies pass through unchanged except the auth header.

## Code style (TypeScript)

- Node.js 24 in Lambda (tests also run on 22), ES modules, `strict` TypeScript, no `any` outside tests.
- Small modules with one job; pure functions where possible; AWS clients created once per Lambda and passed in, so tests can mock them.
- Errors become JSON `{error, reason?}` with the status codes in `docs/ARCHITECTURE.md` §4. No stack traces in responses.
- No new package or Terraform provider without the owner's approval (approved list: `docs/ARCHITECTURE.md` §9).

## Tests

- Vitest with `aws-sdk-client-mock` and a stub AI provider (a local HTTP server). No live AWS and no live AI calls in tests.
- Test names describe behaviour: `wrong password gets 401 without saying which part was wrong`.
- Never weaken, skip or delete a test to make it pass; fix the code, or fix a wrong test in a separate, explained step.
- Live checks (deploy smoke, a real AI call) only with the owner's go-ahead: they cost money.

## Docs and diagrams

- Draw every diagram or chart as Mermaid in a ```` ```mermaid ```` block inside Markdown (flowchart, sequenceDiagram, erDiagram, stateDiagram-v2), so it renders on GitHub, in VS Code, JetBrains IDEs and other editors. No image-only diagrams, ASCII art or tool-specific formats (draw.io, PlantUML).
- Quote labels that contain punctuation; use `<br/>` for line breaks.

## Commits

- One commit per story step, with a plain message describing the change.
- No Co-Authored-By lines, no "Generated with" lines, and no mention of an AI assistant or tool in commit messages or pull requests.
- Never commit `.tfvars` with real values, `.tfstate`, `node_modules`, `dist`, or anything holding a secret. Check the staged diff for keys before committing.
