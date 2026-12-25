# Admin sign-in (Cognito) and the admin Lambda, applied against a mocked AWS provider.
mock_provider "aws" {
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/engapp-lambda-admin" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:ap-southeast-1:123456789012:log-group:/aws/lambda/engapp-admin" }
  }
  mock_resource "aws_lambda_function" {
    defaults = { arn = "arn:aws:lambda:ap-southeast-1:123456789012:function:engapp-admin" }
  }
  mock_resource "aws_lambda_function_url" {
    defaults = { function_url = "https://abc123.lambda-url.ap-southeast-1.on.aws/" }
  }
  mock_resource "aws_ssm_parameter" {
    defaults = { arn = "arn:aws:ssm:ap-southeast-1:123456789012:parameter/engapp/admin/config" }
  }
  mock_resource "aws_dynamodb_table" {
    defaults = { arn = "arn:aws:dynamodb:ap-southeast-1:123456789012:table/engapp-testers" }
  }
  mock_resource "aws_cognito_user_pool" {
    defaults = { id = "ap-southeast-1_TestPool1", arn = "arn:aws:cognito-idp:ap-southeast-1:123456789012:userpool/ap-southeast-1_TestPool1" }
  }
}
mock_provider "archive" {}

variables {
  aws_account_id        = "123456789012"
  admin_email           = "owner@example.com"
  cognito_domain_prefix = "engapp-admin-x7k2"
}

run "pool_allows_no_self_sign_up_and_requires_authenticator_mfa" {
  command = apply

  assert {
    condition     = aws_cognito_user_pool.admin.mfa_configuration == "ON" && aws_cognito_user_pool.admin.software_token_mfa_configuration[0].enabled
    error_message = "MFA must be required, with an authenticator app"
  }
  assert {
    condition     = aws_cognito_user_pool.admin.admin_create_user_config[0].allow_admin_create_user_only
    error_message = "Nobody may sign themselves up"
  }
  assert {
    condition     = aws_cognito_user_pool.admin.user_pool_tier == "LITE" && aws_cognito_user_pool.admin.deletion_protection == "ACTIVE"
    error_message = "Lite tier ($0 at one admin) with deletion protection"
  }
  assert {
    condition     = aws_cognito_user_pool.admin.password_policy[0].minimum_length >= 14
    error_message = "Admin passwords must be at least 14 characters"
  }
}

run "admin_user_is_the_admin_email_and_gets_the_temporary_password_by_email" {
  command = apply

  assert {
    condition     = aws_cognito_user.admin.username == "owner@example.com" && aws_cognito_user.admin.attributes["email"] == "owner@example.com"
    error_message = "The admin's username and email must be admin_email"
  }
  assert {
    condition     = aws_cognito_user.admin.desired_delivery_mediums == toset(["EMAIL"])
    error_message = "The temporary password must go by email"
  }
  assert {
    condition     = strcontains(aws_cognito_user_pool.admin.admin_create_user_config[0].invite_message_template[0].email_message, "https://abc123.lambda-url.ap-southeast-1.on.aws/")
    error_message = "The invitation must name the admin page's address"
  }
}

run "app_client_uses_the_code_flow_without_a_secret_and_returns_to_the_admin_url" {
  command = apply

  assert {
    condition     = !aws_cognito_user_pool_client.admin.generate_secret && aws_cognito_user_pool_client.admin.allowed_oauth_flows == toset(["code"])
    error_message = "Browser client: code flow (with PKCE), no client secret"
  }
  assert {
    condition = (aws_cognito_user_pool_client.admin.callback_urls == toset(["https://abc123.lambda-url.ap-southeast-1.on.aws/"]) &&
    aws_cognito_user_pool_client.admin.logout_urls == toset(["https://abc123.lambda-url.ap-southeast-1.on.aws/"]))
    error_message = "Sign-in and sign-out must return only to the admin page"
  }
  assert {
    condition     = aws_cognito_user_pool_client.admin.access_token_validity == 1 && aws_cognito_user_pool_client.admin.token_validity_units[0].access_token == "hours"
    error_message = "Access tokens must last one hour"
  }
  assert {
    condition     = aws_cognito_user_pool_domain.admin.domain == "engapp-admin-x7k2"
    error_message = "Hosted sign-in domain comes from cognito_domain_prefix"
  }
}

run "admin_lambda_may_read_only_its_config_parameter" {
  command = apply

  assert {
    condition     = module.admin.function_name == "engapp-admin" && output.admin_url == "https://abc123.lambda-url.ap-southeast-1.on.aws/"
    error_message = "engapp-admin, with its URL as admin_url"
  }
  assert {
    condition = (jsondecode(aws_iam_role_policy.admin_config.policy).Statement[0].Action == "ssm:GetParameter" &&
    jsondecode(aws_iam_role_policy.admin_config.policy).Statement[0].Resource == "arn:aws:ssm:ap-southeast-1:123456789012:parameter/engapp/admin/config")
    error_message = "The admin Lambda may read only /engapp/admin/config"
  }
}

run "config_parameter_is_a_plain_string_holding_no_secret" {
  command = apply

  assert {
    condition     = aws_ssm_parameter.admin_config.name == "/engapp/admin/config" && aws_ssm_parameter.admin_config.type == "String"
    error_message = "Plain String parameter at /engapp/admin/config"
  }
  assert {
    condition     = keys(jsondecode(aws_ssm_parameter.admin_config.value)) == ["clientId", "domain", "region", "userPoolId"]
    error_message = "Only the pool, client, domain and region (none secret)"
  }
  assert {
    condition     = jsondecode(aws_ssm_parameter.admin_config.value).domain == "https://engapp-admin-x7k2.auth.ap-southeast-1.amazoncognito.com"
    error_message = "The hosted sign-in address"
  }
}

run "admin_logs_are_in_the_saved_queries" {
  command = apply

  assert {
    condition     = alltrue([for q in aws_cloudwatch_query_definition.this : contains(q.log_group_names, "/aws/lambda/engapp-admin")])
    error_message = "Every saved query must also search the admin logs"
  }
}

run "testers_table_is_on_demand_with_ttl_recovery_and_deletion_protection" {
  command = apply

  assert {
    condition     = aws_dynamodb_table.testers.name == "engapp-testers" && aws_dynamodb_table.testers.billing_mode == "PAY_PER_REQUEST"
    error_message = "engapp-testers, on-demand"
  }
  assert {
    condition     = aws_dynamodb_table.testers.hash_key == "pk" && aws_dynamodb_table.testers.range_key == "sk"
    error_message = "Keys pk and sk (docs/ARCHITECTURE.md §5)"
  }
  assert {
    condition     = aws_dynamodb_table.testers.ttl[0].enabled && aws_dynamodb_table.testers.ttl[0].attribute_name == "expiresAt"
    error_message = "Usage items expire by TTL on expiresAt"
  }
  assert {
    condition     = aws_dynamodb_table.testers.point_in_time_recovery[0].enabled && aws_dynamodb_table.testers.deletion_protection_enabled
    error_message = "Point-in-time recovery and deletion protection"
  }
}

run "admin_lambda_may_use_only_the_testers_table" {
  command = apply

  assert {
    condition     = jsondecode(aws_iam_role_policy.admin_testers.policy).Statement[0].Resource == "arn:aws:dynamodb:ap-southeast-1:123456789012:table/engapp-testers"
    error_message = "Only the testers table"
  }
  assert {
    condition = alltrue([for action in jsondecode(aws_iam_role_policy.admin_testers.policy).Statement[0].Action :
    contains(["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query", "dynamodb:Scan", "dynamodb:BatchWriteItem"], action)])
    error_message = "Item reads and writes only, no table changes"
  }
}

run "admin_lambda_may_write_key_parameters_but_never_read_them" {
  command = apply

  assert {
    condition = anytrue([for s in jsondecode(aws_iam_role_policy.admin_keys.policy).Statement :
    s.Effect == "Allow" && s.Action == "ssm:PutParameter" && s.Resource == "arn:aws:ssm:ap-southeast-1:123456789012:parameter/engapp/keys/*"])
    error_message = "The admin Lambda may write /engapp/keys/*"
  }
  assert {
    condition = anytrue([for s in jsondecode(aws_iam_role_policy.admin_keys.policy).Statement :
    s.Effect == "Deny" && contains(s.Action, "ssm:GetParameter") && s.Resource == "arn:aws:ssm:ap-southeast-1:123456789012:parameter/engapp/keys/*"])
    error_message = "The admin Lambda must be denied reading the keys"
  }
  assert {
    condition = anytrue([for s in jsondecode(aws_iam_role_policy.admin_keys.policy).Statement :
    s.Effect == "Allow" && s.Action == "ssm:DescribeParameters"])
    error_message = "The admin Lambda may list key metadata"
  }
}

run "admin_email_must_be_an_email" {
  command = plan
  variables { admin_email = "<your email>" }
  expect_failures = [var.admin_email]
}

run "cognito_prefix_must_be_lower_case_without_reserved_words" {
  command = plan
  variables { cognito_domain_prefix = "EngApp-Cognito" }
  expect_failures = [var.cognito_domain_prefix]
}

run "proxy_may_read_and_update_testers_and_get_or_create_only_the_signing_key" {
  command = apply

  assert {
    condition = (module.ai_proxy.function_name == "engapp-ai-proxy" &&
      jsondecode(aws_iam_role_policy.proxy_testers.policy).Statement[0].Resource == "arn:aws:dynamodb:ap-southeast-1:123456789012:table/engapp-testers" &&
    toset(jsondecode(aws_iam_role_policy.proxy_testers.policy).Statement[0].Action) == toset(["dynamodb:GetItem", "dynamodb:UpdateItem"]))
    error_message = "The proxy may only read and update tester items"
  }
  assert {
    condition = (toset(jsondecode(aws_iam_role_policy.proxy_signing_key.policy).Statement[0].Action) == toset(["ssm:GetParameter", "ssm:PutParameter"]) &&
    jsondecode(aws_iam_role_policy.proxy_signing_key.policy).Statement[0].Resource == "arn:aws:ssm:ap-southeast-1:123456789012:parameter/engapp/token-signing-key")
    error_message = "The proxy may get or create only /engapp/token-signing-key"
  }
}

run "proxy_may_read_ai_keys_and_gets_the_model_allowlist" {
  command = apply

  assert {
    condition = (jsondecode(aws_iam_role_policy.proxy_keys.policy).Statement[0].Action == "ssm:GetParameter" &&
    jsondecode(aws_iam_role_policy.proxy_keys.policy).Statement[0].Resource == "arn:aws:ssm:ap-southeast-1:123456789012:parameter/engapp/keys/*")
    error_message = "The proxy may read only the AI key parameters"
  }
  assert {
    condition     = contains(jsondecode(module.ai_proxy.environment["ALLOWED_MODELS"]).gemini, "gemini-3.8-flash") && contains(jsondecode(module.ai_proxy.environment["ALLOWED_MODELS"]).claude, "claude-haiku-5-5")
    error_message = "The allowlist reaches the proxy as JSON"
  }
  assert {
    condition     = module.ai_proxy.reserved_concurrency == -1
    error_message = "No reservation by default (new accounts can't reserve any)"
  }
}

run "admin_gets_the_model_allowlist" {
  command = plan

  assert {
    condition     = jsondecode(module.admin.environment["ALLOWED_MODELS"]) == jsondecode(module.ai_proxy.environment["ALLOWED_MODELS"])
    error_message = "The admin page offers the models the proxy allows"
  }
}

run "reserved_concurrency_can_be_set" {
  command = plan
  variables { ai_proxy_reserved_concurrency = 5 }

  assert {
    condition     = module.ai_proxy.reserved_concurrency == 5
    error_message = "The variable sets the proxy's reserved concurrency"
  }
}

run "allowed_models_need_every_provider" {
  command = plan
  variables { allowed_models = { gemini = ["gemini-3.8-flash"] } }
  expect_failures = [var.allowed_models]
}

run "default_limits_reach_both_lambdas" {
  command = apply

  assert {
    condition = alltrue([for env in [module.ai_proxy.environment, module.admin.environment] :
    env["DEFAULT_DAILY_LIMIT"] == "300" && env["DEFAULT_MONTHLY_LIMIT"] == "3000"])
    error_message = "Both Lambdas get 300 a day and 3,000 a month by default"
  }
}

run "default_limits_must_be_whole_numbers_in_range" {
  command = plan
  variables { default_daily_limit = -1 }
  expect_failures = [var.default_daily_limit]
}
