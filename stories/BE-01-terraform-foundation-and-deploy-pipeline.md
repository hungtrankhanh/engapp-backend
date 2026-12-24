# BE-01: Terraform foundation and deploy pipeline

| Field | Value |
| --- | --- |
| Epic | Backend for testers |
| Release | Testers |
| Estimate | 2 days |
| Depends on | None |
| Unblocks | BE-02 BE-05 BE-10 |
| Status | Green |

## User story

As the owner, I want the backend's AWS resources created and updated only from code, so that I never deploy by hand in the AWS console.

## Why

Every later story adds resources; they need state and a repeatable deploy first.

> Revised 2026-12-25: deploys run from the owner's Mac; the GitHub OIDC provider, deploy roles and `deploy.yml` were removed (decisions log in `docs/ARCHITECTURE.md`). Scope and criteria below are updated to match.

## Scope

- `infra/bootstrap/`: private, versioned, encrypted S3 bucket for Terraform state
- `infra/`: providers, S3 backend with state locking (`use_lockfile`), variables with placeholders and `terraform.tfvars.example` (account, region, bucket, admin email, Cognito prefix)
- `backend/`: TypeScript project (esbuild, Vitest) with an `ai-proxy` Lambda that answers `GET /health` with `ok`
- Lambda `ai-proxy` (nodejs24.x, arm64, 256 MB), its Function URL (response streaming), IAM role and a log group kept 30 days (variable), JSON log format and level from the `log_level` variable
- Shared logger `backend/src/shared/log.ts` per `docs/LOGGING.md`: JSON lines, request ID (the caller's `x-request-id` or the Lambda's), field allowlist, `x-request-id` on every response
- Saved Logs Insights queries from `docs/LOGGING.md` §5 (`aws_cloudwatch_query_definition`)
- `.github/workflows/ci.yml` (pull requests: `npm test`, build, `terraform fmt -check`, `validate`, `test`; no AWS access)
- `docs/DEPLOYMENT.md` brought in line with what was built (bootstrap, deploy from the Mac)

## Out of scope

- Admin, Cognito, DynamoDB (BE-02, BE-03)
- Any AI forwarding (BE-06)

## Acceptance criteria

- [ ] Given the placeholders are filled and the bootstrap applied, when the owner runs `terraform apply` from the Mac, then the change is applied with the owner's own AWS sign-in and no access key stored in the repository or GitHub
- [ ] Given a pull request that changes `infra/`, then the workflow runs the tests and fails on unformatted or invalid Terraform
- [ ] Given the deploy finished, when I call `GET /health` on the `ai-proxy` URL, then it answers `ok`
- [ ] Given the repository, then it contains no AWS account secret, access key or real account ID outside the placeholders file the owner fills
- [ ] Given any request, then the response has an `x-request-id` and the log lines of that request carry the same ID, as JSON with only allowlisted fields

## Technical notes

- Tools and packages approved 2026-12-21 (`docs/ARCHITECTURE.md` §9); one environment
- Terraform 1.11+; AWS provider pinned

## References

- [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md), [docs/SEQUENCES.md](../docs/SEQUENCES.md), [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md)

## Tests

- Vitest: `/health` answers `ok`; an unknown path answers 404
- Vitest: the logger drops fields not on the allowlist, reuses the caller's request ID, and never writes an `Authorization` header or a body
- CI: `terraform fmt -check`, `validate`
- Manual after the first deploy: `curl` `/health`

## Definition of done

- [ ] Implementation plan written first, with the least code change (CLAUDE.md format)
- [ ] Tests written first and seen failing (red) before the implementation; then all green
- [ ] `npm test` passes; `terraform fmt -check` and `terraform validate` pass; CI green
- [ ] Every acceptance criterion above checked by a test or a recorded manual check (after a deploy)
- [ ] No secret in the repo, Terraform state, logs or a response
- [ ] `docs/` updated if the design changed (and the decisions log in `docs/ARCHITECTURE.md`)
