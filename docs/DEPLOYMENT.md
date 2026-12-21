# Deployment and operations

Everything in AWS comes from the Terraform code in `infra/`. Nobody creates or changes resources in the AWS console. Flows as diagrams: [SEQUENCES.md](SEQUENCES.md) §1 and §2.

> Status: built so far: the state bucket, the deploy roles, both workflows (BE-01), the `ai-proxy` Lambda (`/health` only) and the admin sign-in with Cognito (BE-02). Testers, keys and AI forwarding arrive with BE-03 to BE-07.

## 1. What the owner provides (placeholders until then)

| Value | Example | Where it goes |
| --- | --- | --- |
| AWS account ID | `123456789012` | `infra/bootstrap/terraform.tfvars`, GitHub variable `AWS_ACCOUNT_ID` |
| Region | `ap-southeast-1` | both tfvars, GitHub variable `AWS_REGION` |
| GitHub repository | `hungtrankhanh/engapp-backend` | `infra/bootstrap/terraform.tfvars` (who may deploy) |
| State bucket name | `engapp-tfstate-123456789012` | bootstrap tfvars, GitHub variable `TF_STATE_BUCKET` |
| Admin email | `owner@example.com` | `infra/terraform.tfvars`, GitHub variable `ADMIN_EMAIL` (your admin username; the first temporary password is emailed here) |
| Cognito domain prefix | `engapp-admin-x7k2` | `infra/terraform.tfvars`, GitHub variable `COGNITO_DOMAIN_PREFIX` (any unused prefix: lower case, no `aws`, `amazon` or `cognito`) |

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
| `ADMIN_EMAIL` | Your email (the admin's username) |
| `COGNITO_DOMAIN_PREFIX` | Your chosen prefix |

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
terraform output      # ai_proxy_url, admin_url
curl -i "$(terraform output -raw ai_proxy_url)health"   # 200, ok, x-request-id
```

## 4. After the first deploy

1. **First admin sign-in.** Cognito emails `admin_email` a temporary password (valid 7 days) with the admin page's address. Open `admin_url`, click Sign in, enter your email and the temporary password, then:
   - set a new password (at least 14 characters, with upper and lower case letters and a digit);
   - scan the QR code with an authenticator app (Apple Passwords, Google Authenticator, 1Password…) and type its 6-digit code.
   The page then shows your email and Sign out. From then on every sign-in asks for the password and a code. The access token lasts 1 hour and is kept only in that browser tab.
   - Lost the email or it expired: change nothing in the console; `terraform apply -replace=aws_cognito_user.admin` sends a new one.
2. In the admin page: save the AI keys you have (Gemini now; Claude and OpenAI when you get them).
3. Create a tester for yourself (for example `smoke`), then run the end-to-end check from the Mac. It makes two tiny Gemini calls (a fraction of a cent), asks for the tester's password without showing it, and prints PASS or FAIL with a request ID for each step:
   ```
   PROXY_URL="$(cd infra && terraform output -raw ai_proxy_url)" TESTER_USERNAME=smoke scripts/smoke.sh
   ```
   It checks `/health`, a wrong password (401), sign-in, a model not on the allowlist (404), and one Gemini call, plain and streamed. A FAIL names its request ID: paste it into the saved query `engapp/one-request` to see every log line of that request. The wrong-password step counts as one failed sign-in; the right one right after clears it.
   Then search the logs for secrets (should find nothing): `aws logs filter-log-events --log-group-name /aws/lambda/engapp-ai-proxy --filter-pattern '"Bearer"'`, and the same for part of the tester's password and the start of the Gemini key.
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
| App gets 404 `model_not_allowed` | The app uses a model not in `allowed_models`: add it in `infra/terraform.tfvars` (or the variable's default) and merge |
| App gets 502 | `engapp/errors-24h`: `ai.response` with `reason` `timeout` (the provider took over 55 s) or `upstream_error` (no connection) |
| App gets 429 | Tester reached the daily or monthly limit (`engapp/refusals`: `daily_limit`, `monthly_limit`); raise their limits in the admin page, or the defaults with `default_daily_limit`, `default_monthly_limit` |
| Slow replies | `engapp/slow-replies`: compare `firstByteMs` (provider) with `coldStart` (Lambda start-up) |
| Admin page says not signed in after sign-in | The Cognito callback URL doesn't match `admin_url` (Terraform sets it; re-apply) |
| First deploy fails on the Cognito domain | The `cognito_domain_prefix` is already used by another AWS customer: choose another, update the variable, re-run |
| Admin API answers 401 | `engapp/refusals`: `admin.denied` with `no_token`, `bad_token` or `expired`; sign in again |
| Admin page or API answers 500 | `engapp/errors-24h`: usually `/engapp/admin/config` unreadable (re-apply) |
| Tester can't sign in | `engapp/sign-in-failures`: `wrong_credentials` (reset the password in the admin page), `locked` (wait 15 minutes, or reset the password to unlock now), `disabled` (enable them) |
| Every tester is signed out at once | The token-signing key was rotated (its parameter deleted); the app signs in again by itself |
