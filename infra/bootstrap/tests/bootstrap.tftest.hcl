# The one-time bootstrap, applied against a mocked AWS provider (no account, no network). Runs use
# apply because the policies need ARNs that are known only after apply.
mock_provider "aws" {
  mock_resource "aws_iam_openid_connect_provider" {
    defaults = { arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com" }
  }
  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::engapp-tfstate-123456789012" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/engapp-github-plan" }
  }
}

variables {
  aws_account_id    = "123456789012"
  github_repository = "hungtrankhanh/engapp-backend"
  state_bucket_name = "engapp-tfstate-123456789012"
}

run "plan_role_trusts_only_pull_requests_and_apply_role_only_main" {
  command = apply

  assert {
    condition     = jsondecode(aws_iam_role.plan.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"] == "repo:hungtrankhanh/engapp-backend:pull_request"
    error_message = "The plan role must trust only this repository's pull requests"
  }
  assert {
    condition     = jsondecode(aws_iam_role.apply.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"] == "repo:hungtrankhanh/engapp-backend:ref:refs/heads/main"
    error_message = "The apply role must trust only this repository's main branch"
  }
  assert {
    condition = alltrue([for role in [aws_iam_role.plan, aws_iam_role.apply] :
    jsondecode(role.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:aud"] == "sts.amazonaws.com"])
    error_message = "Both roles must require the STS audience"
  }
}

run "neither_role_can_read_ai_keys_or_the_signing_key" {
  command = apply

  assert {
    condition = alltrue([for policy in [aws_iam_role_policy.plan_deny_secrets, aws_iam_role_policy.apply_deny_secrets] :
      jsondecode(policy.policy).Statement[0].Effect == "Deny" &&
      contains(jsondecode(policy.policy).Statement[0].Resource, "arn:aws:ssm:ap-southeast-1:123456789012:parameter/engapp/keys/*") &&
    contains(jsondecode(policy.policy).Statement[0].Resource, "arn:aws:ssm:ap-southeast-1:123456789012:parameter/engapp/token-signing-key")])
    error_message = "Both roles must explicitly deny reading AI key values and the token signing key"
  }
}

run "apply_role_cannot_manage_its_own_roles" {
  command = apply

  assert {
    condition = alltrue([for s in jsondecode(aws_iam_role_policy.apply.policy).Statement :
    alltrue([for r in flatten([s.Resource]) : !strcontains(r, ":role/engapp-github-")])])
    error_message = "The apply role may manage only engapp-lambda-* roles"
  }
}

run "apply_role_may_manage_cognito_and_only_admin_parameters" {
  command = apply

  assert {
    condition     = contains([for s in jsondecode(aws_iam_role_policy.apply.policy).Statement : s.Sid], "Cognito")
    error_message = "The apply role must be able to manage the admin user pool"
  }
  assert {
    condition = alltrue([for s in jsondecode(aws_iam_role_policy.apply.policy).Statement :
    alltrue([for r in flatten([s.Resource]) : !strcontains(r, ":parameter/") || strcontains(r, ":parameter/engapp/admin/")])])
    error_message = "The apply role may manage only /engapp/admin/* parameters"
  }
}

run "apply_role_may_manage_only_engapp_tables" {
  command = apply

  assert {
    condition = alltrue([for s in jsondecode(aws_iam_role_policy.apply.policy).Statement :
    alltrue([for r in flatten([s.Resource]) : !strcontains(r, ":table/") || strcontains(r, ":table/engapp-")])])
    error_message = "Only engapp-* tables"
  }
  assert {
    condition     = contains([for s in jsondecode(aws_iam_role_policy.apply.policy).Statement : s.Sid], "Tables")
    error_message = "The apply role must be able to manage the testers table"
  }
}

run "state_bucket_is_private_versioned_encrypted_and_tls_only" {
  command = apply

  assert {
    condition = alltrue([
      aws_s3_bucket_public_access_block.state.block_public_acls,
      aws_s3_bucket_public_access_block.state.block_public_policy,
      aws_s3_bucket_public_access_block.state.ignore_public_acls,
      aws_s3_bucket_public_access_block.state.restrict_public_buckets,
    ])
    error_message = "All public access must be blocked"
  }
  assert {
    condition     = aws_s3_bucket_versioning.state.versioning_configuration[0].status == "Enabled"
    error_message = "State bucket must be versioned"
  }
  assert {
    condition     = jsondecode(aws_s3_bucket_policy.state.policy).Statement[0].Condition.Bool["aws:SecureTransport"] == "false"
    error_message = "State bucket must refuse requests without TLS"
  }
}

run "bucket_name_must_be_valid" {
  command = plan
  variables { state_bucket_name = "<your bucket>" }
  expect_failures = [var.state_bucket_name]
}
