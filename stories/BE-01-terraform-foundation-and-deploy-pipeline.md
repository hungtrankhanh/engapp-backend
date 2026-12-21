# BE-01: Terraform foundation and deploy pipeline

| Field | Value |
| --- | --- |
| Epic | Backend for testers |
| Release | Testers |
| Estimate | 2 days |
| Depends on | None |
| Unblocks | BE-02 BE-05 BE-10 |
| Status | To do |

## User story

As the owner, I want the backend's AWS resources created and updated only from code, so that I never deploy by hand in the AWS console.

## Why

Every later story adds resources; they need state, a deploy role and a pipeline first.

## Scope

- `infra/bootstrap/`: private, versioned, encrypted S3 bucket for Terraform state; GitHub OIDC provider and a deploy role trusted only by the `engapp-backend` repository's `main` branch and pull requests
- `infra/`: providers, S3 backend with state locking (`use_lockfile`), variables with placeholders and `terraform.tfvars.example` (account, region, repository, bucket, admin email, Cognito prefix)
- `backend/`: TypeScript project (esbuild, Vitest) with an `ai-proxy` Lambda that answers `GET /health` with `ok`
- Lambda `ai-proxy` (nodejs22.x, arm64, 256 MB), its Function URL (response streaming), IAM role and a log group kept 7 days
- `.github/workflows/ci.yml` (pull requests: `npm test`, build, `terraform fmt -check`, `validate`, `plan`) and `deploy.yml` (`main`: build, `terraform apply`, `GET /health`)
- `docs/DEPLOYMENT.md` brought in line with what was built (bootstrap apply, repository variables)

## Out of scope

- Admin, Cognito, DynamoDB (BE-02, BE-03)
- Any AI forwarding (BE-06)

## Acceptance criteria

- [ ] Given the placeholders are filled and the bootstrap applied, when a change to `infra/` merges to `main`, then GitHub Actions applies it with no stored AWS access keys
- [ ] Given a pull request that changes `infra/`, then the workflow shows the Terraform plan and fails on unformatted or invalid Terraform
- [ ] Given the deploy finished, when I call `GET /health` on the `ai-proxy` URL, then it answers `ok`
- [ ] Given the repository, then it contains no AWS account secret, access key or real account ID outside the placeholders file the owner fills

## Technical notes

- Tools and packages approved 2026-12-21 (`docs/ARCHITECTURE.md` §9); one environment
- Terraform 1.11+; AWS provider pinned

## References

- [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md), [docs/SEQUENCES.md](../docs/SEQUENCES.md), [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md)

## Tests

- Vitest: `/health` answers `ok`; an unknown path answers 404
- CI: `terraform fmt -check`, `validate`
- Manual after the first deploy: `curl` `/health`

## Definition of done

- [ ] Implementation plan written first, with the least code change (CLAUDE.md format)
- [ ] Tests written first and seen failing (red) before the implementation; then all green
- [ ] `npm test` passes; `terraform fmt -check` and `terraform validate` pass; CI green
- [ ] Every acceptance criterion above checked by a test or a recorded manual check (after a deploy)
- [ ] No secret in the repo, Terraform state, logs or a response
- [ ] `docs/` updated if the design changed (and the decisions log in `docs/ARCHITECTURE.md`)
