# Deployment and operations

Everything in AWS comes from the Terraform code in `infra/`. Nobody creates or changes resources in the AWS console. Flows as diagrams: [SEQUENCES.md](SEQUENCES.md) §1 and §2.

> Status: the Terraform and workflows are written in story BE-01. Until then this page describes the target.

## 1. What the owner provides (placeholders until then)

| Value | Example | Where it goes |
| --- | --- | --- |
| AWS account ID | `123456789012` | `infra/bootstrap/terraform.tfvars`, GitHub variable `AWS_ACCOUNT_ID` |
| Region | `ap-southeast-1` | both tfvars, GitHub variable `AWS_REGION` |
| GitHub repository | `hungtrankhanh/engapp-backend` | `infra/bootstrap/terraform.tfvars` (who may deploy) |
| State bucket name | `engapp-tfstate-123456789012` | bootstrap tfvars, GitHub variable `TF_STATE_BUCKET` |
| Admin email | `owner@example.com` | GitHub variable `ADMIN_EMAIL` |
| Cognito domain prefix | `engapp-admin-x7k2` | GitHub variable `COGNITO_DOMAIN_PREFIX` |

None of these is a secret. Real `*.tfvars` files stay on the owner's Mac (`.gitignore`); only `*.tfvars.example` is committed.

## 2. One-time bootstrap (owner, from the Mac)

Needs Terraform 1.11+ and the AWS CLI signed in to the account with admin rights (for example `aws sso login` or an admin profile).

```
cd infra/bootstrap
cp terraform.tfvars.example terraform.tfvars     # fill in the values above
terraform init
terraform apply                                   # creates the state bucket and the GitHub deploy role
terraform output                                  # copy deploy_role_arn
```

Then in GitHub: repository Settings > Secrets and variables > Actions > Variables: add `AWS_ROLE_ARN` (from the output), `AWS_REGION`, `AWS_ACCOUNT_ID`, `TF_STATE_BUCKET`, `ADMIN_EMAIL`, `COGNITO_DOMAIN_PREFIX`. These are variables, not secrets: none of them is sensitive.

The bootstrap's own state stays on the Mac (`infra/bootstrap/terraform.tfstate`, ignored by git); it only holds the bucket and the role. Keep the folder, or re-import if the Mac is replaced.

## 3. Deploy

- **Normal way:** open a pull request; GitHub runs the tests and shows the Terraform plan; merge to `main`; GitHub applies it and checks `/health`.
- **From the Mac** (same result, for example before CI exists):

```
cd backend && npm ci && npm test && npm run build && cd ..
cd infra
terraform init -backend-config="bucket=<state bucket>" -backend-config="region=<region>"
terraform plan -var-file=terraform.tfvars
terraform apply -var-file=terraform.tfvars
terraform output      # ai_proxy_url, admin_url, cognito_login_url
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
| Pull request shows no plan | GitHub variables missing, or the deploy role's trust doesn't match the repository name |
| Apply waits for a lock | Another run is applying; the S3 lock file clears when it ends |
| App gets 503 for one provider | No key saved for that provider |
| App gets 429 | Tester reached the daily or monthly limit (`engapp/refusals`) |
| Slow replies | `engapp/slow-replies`: compare `firstByteMs` (provider) with `coldStart` (Lambda start-up) |
| Admin page says not signed in after sign-in | The Cognito callback URL doesn't match `admin_url` (Terraform sets it; re-apply) |
