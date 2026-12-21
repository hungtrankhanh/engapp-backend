# Deployment and operations

Everything in AWS comes from the Terraform code in `infra/`. Nobody creates or changes resources in the AWS console. Flows as diagrams: [SEQUENCES.md](SEQUENCES.md) §1 and §2.

> Status: BE-01 built the state bucket, the deploy roles, the `ai-proxy` Lambda and both workflows. The admin, Cognito and DynamoDB parts arrive with BE-02 to BE-04.

## 1. What the owner provides (placeholders until then)

| Value | Example | Where it goes |
| --- | --- | --- |
| AWS account ID | `123456789012` | `infra/bootstrap/terraform.tfvars`, GitHub variable `AWS_ACCOUNT_ID` |
| Region | `ap-southeast-1` | both tfvars, GitHub variable `AWS_REGION` |
| GitHub repository | `hungtrankhanh/engapp-backend` | `infra/bootstrap/terraform.tfvars` (who may deploy) |
| State bucket name | `engapp-tfstate-123456789012` | bootstrap tfvars, GitHub variable `TF_STATE_BUCKET` |
| Admin email (from BE-02) | `owner@example.com` | GitHub variable `ADMIN_EMAIL` |
| Cognito domain prefix (from BE-02) | `engapp-admin-x7k2` | GitHub variable `COGNITO_DOMAIN_PREFIX` |

None of these is a secret. Real `*.tfvars` files stay on the owner's Mac (`.gitignore`); only `*.tfvars.example` is committed.

## 2. One-time bootstrap (owner, from the Mac)

Needs Terraform 1.11+ and the AWS CLI signed in to the account with admin rights (for example `aws sso login` or an admin profile).

- **Terraform:** `brew install hashicorp/tap/terraform`, or, if Homebrew asks for newer Command Line Tools, HashiCorp's own build: download `terraform_<version>_darwin_arm64.zip` and `terraform_<version>_SHA256SUMS` from releases.hashicorp.com, check with `shasum -a 256 -c`, and put `terraform` in `~/.local/bin` (on the `PATH`). CI uses 1.17.3.
- **AWS CLI:** `brew install awscli`, or Apple's installer package from AWS. Only the owner's bootstrap and `aws logs tail` need it.

```
cd infra/bootstrap
cp terraform.tfvars.example terraform.tfvars     # fill in the values above
terraform init
terraform test                                    # optional: checks the plan against a mocked AWS
terraform apply                                   # creates the state bucket, GitHub's OIDC provider and two roles
terraform output                                  # state_bucket, plan_role_arn, apply_role_arn
```

Then in GitHub: repository Settings > Secrets and variables > Actions > **Variables** (not secrets; none of them is sensitive):

| Variable | Value |
| --- | --- |
| `AWS_PLAN_ROLE_ARN` | `plan_role_arn` output: pull requests plan with it (read-only, cannot change AWS or read AI keys) |
| `AWS_APPLY_ROLE_ARN` | `apply_role_arn` output: only `main` can use it; it may change only `engapp-*` resources |
| `AWS_ACCOUNT_ID` | Your 12-digit account ID |
| `AWS_REGION` | `ap-southeast-1` |
| `TF_STATE_BUCKET` | `state_bucket` output |
| `ADMIN_EMAIL`, `COGNITO_DOMAIN_PREFIX` | From BE-02 |

Until `AWS_PLAN_ROLE_ARN` and `AWS_APPLY_ROLE_ARN` are set, the workflows run the tests and skip the plan and the deploy.

The bootstrap's own state stays on the Mac (`infra/bootstrap/terraform.tfstate`, ignored by git); it only holds the bucket and the role. Keep the folder, or re-import if the Mac is replaced.

## 3. Deploy

- **Normal way:** open a pull request; GitHub runs the tests and shows the Terraform plan in the run's summary; merge to `main`; GitHub tests again, applies it and checks that `GET /health` answers `ok` with an `x-request-id` header.
- **From the Mac** (same result, for example before CI exists):

```
cd backend && npm ci && npm test && npm run build && cd ..
cd infra
terraform init -backend-config="bucket=<state bucket>" -backend-config="region=<region>"
terraform plan
terraform apply       # terraform.tfvars is read automatically
terraform output      # ai_proxy_url (admin_url and cognito_login_url from BE-02)
curl -i "$(terraform output -raw ai_proxy_url)health"   # 200, ok, x-request-id
```

## 4. After the first deploy

1. Cognito emails the admin a temporary password. Open `admin_url`, sign in, set a new password and MFA (an authenticator app).
2. In the admin page: save the AI keys you have (Gemini now; Claude and OpenAI when you get them).
3. Create a tester for yourself and test: `curl` sign-in and `/health` (commands in BE-10), then the app.
4. Put `ai_proxy_url` in the app's `ModelCatalog` (app story BE-08).

## 5. Everyday operations

| Task | How |
| --- | --- |
| Add a tester | Admin page > Create tester; send the username and password |
| Tester forgot the password | Admin page > Reset password |
| Stop a tester at once | Admin page > Disable |
| Change a tester's limits | Admin page > Limits |
| Change an AI key | Admin page > Keys > paste, Save (live within 5 minutes) |
| Change default limits, allowed models, memory, timeouts | Edit the Terraform variable, pull request, merge |
| Investigate a problem | Get the request ID (the app shows it under an error's details) or a time and tester; run the saved Logs Insights query `engapp/one-request` or `engapp/tester-activity`; see [LOGGING.md](LOGGING.md) |
| Watch live | `aws logs tail /aws/lambda/engapp-ai-proxy --follow --format short` |
| More detail for a while | Terraform variable `log_level = "DEBUG"`, merge; set back to `INFO` afterwards |
| Remove everything | `terraform destroy` in `infra/`, then in `infra/bootstrap/` (empty the state bucket first) |

## 6. If something goes wrong

| Symptom | Likely cause |
| --- | --- |
| Pull request shows no plan | `AWS_PLAN_ROLE_ARN` not set, or the repository name in the bootstrap's `github_repository` doesn't match |
| Deploy fails with `AccessDenied` | The apply role lacks a permission a new resource needs: add it in `infra/bootstrap/main.tf` and re-apply the bootstrap from the Mac |
| Terraform refuses: "account ID not allowed" | `aws_account_id` doesn't match the credentials in use (a safety check) |
| Apply waits for a lock | Another run is applying; the S3 lock file clears when it ends |
| App gets 503 for one provider | No key saved for that provider |
| App gets 429 | Tester reached the daily or monthly limit (`engapp/refusals`) |
| Slow replies | `engapp/slow-replies`: compare `firstByteMs` (provider) with `coldStart` (Lambda start-up) |
| Admin page says not signed in after sign-in | The Cognito callback URL doesn't match `admin_url` (Terraform sets it; re-apply) |
