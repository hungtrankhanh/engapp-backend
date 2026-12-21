# The root configuration, planned against a mocked AWS provider.
mock_provider "aws" {}
mock_provider "archive" {}

variables {
  aws_account_id        = "123456789012"
  admin_email           = "owner@example.com"
  cognito_domain_prefix = "engapp-admin-x7k2"
}

run "defaults_plan_with_seven_saved_queries" {
  command = plan

  assert {
    condition     = length(aws_cloudwatch_query_definition.this) == 7
    error_message = "docs/LOGGING.md §5 lists seven saved queries"
  }
  assert {
    condition     = alltrue([for q in aws_cloudwatch_query_definition.this : startswith(q.name, "engapp/")])
    error_message = "Saved queries live under engapp/"
  }
  assert {
    condition     = var.log_retention_days == 30 && var.log_level == "INFO" && var.aws_region == "ap-southeast-1"
    error_message = "Defaults: 30 days, INFO, ap-southeast-1"
  }
}

run "log_level_must_be_a_known_level" {
  command = plan
  variables { log_level = "LOUD" }
  expect_failures = [var.log_level]
}

run "account_id_must_be_twelve_digits" {
  command = plan
  variables { aws_account_id = "<your account>" }
  expect_failures = [var.aws_account_id]
}

run "retention_must_be_a_cloudwatch_value" {
  command = plan
  variables { log_retention_days = 31 }
  expect_failures = [var.log_retention_days]
}
