# The shared Lambda module, planned against a mocked AWS provider (no account, no network).
mock_provider "aws" {
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/engapp-lambda-ai-proxy" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:ap-southeast-1:123456789012:log-group:/aws/lambda/engapp-ai-proxy" }
  }
  mock_resource "aws_lambda_function" {
    defaults = { arn = "arn:aws:lambda:ap-southeast-1:123456789012:function:engapp-ai-proxy" }
  }
}
mock_provider "archive" {}

variables {
  name               = "ai-proxy"
  source_dir         = "../backend/dist/proxy"
  invoke_mode        = "RESPONSE_STREAM"
  timeout_seconds    = 60
  log_level          = "INFO"
  log_retention_days = 30
}

run "proxy_is_arm64_256mb_node24_with_a_streamed_public_url" {
  command = plan
  module { source = "./modules/lambda" }

  assert {
    condition     = aws_lambda_function.this.function_name == "engapp-ai-proxy"
    error_message = "Function name must be engapp-<name>"
  }
  assert {
    condition     = aws_lambda_function.this.architectures == tolist(["arm64"]) && aws_lambda_function.this.memory_size == 256
    error_message = "Must be arm64 with 256 MB"
  }
  assert {
    condition     = aws_lambda_function.this.runtime == "nodejs24.x" && aws_lambda_function.this.handler == "index.handler"
    error_message = "Must run index.handler on nodejs24.x"
  }
  assert {
    condition     = aws_lambda_function.this.timeout == 60
    error_message = "Timeout must come from the variable"
  }
  assert {
    condition     = aws_lambda_function_url.this.invoke_mode == "RESPONSE_STREAM" && aws_lambda_function_url.this.authorization_type == "NONE"
    error_message = "URL must stream and be public (the code checks tokens)"
  }
  assert {
    condition     = aws_lambda_permission.url.action == "lambda:InvokeFunctionUrl" && aws_lambda_permission.url.function_url_auth_type == "NONE"
    error_message = "Public URL needs lambda:InvokeFunctionUrl"
  }
  assert {
    condition     = aws_lambda_permission.invoke.action == "lambda:InvokeFunction" && aws_lambda_permission.invoke.invoked_via_function_url == true
    error_message = "lambda:InvokeFunction must be limited to calls through the URL"
  }
}

run "logs_are_kept_30_days_with_our_level_and_text_format" {
  command = plan
  module { source = "./modules/lambda" }

  assert {
    condition     = aws_cloudwatch_log_group.this.name == "/aws/lambda/engapp-ai-proxy" && aws_cloudwatch_log_group.this.retention_in_days == 30
    error_message = "Log group must be /aws/lambda/engapp-<name>, kept 30 days"
  }
  assert {
    condition     = aws_lambda_function.this.environment[0].variables["LOG_LEVEL"] == "INFO"
    error_message = "LOG_LEVEL must come from the variable"
  }
  assert {
    condition     = aws_lambda_function.this.logging_config[0].log_format == "Text" && aws_lambda_function.this.logging_config[0].log_group == "/aws/lambda/engapp-ai-proxy"
    error_message = "Our logger writes flat JSON lines itself; Lambda's format stays Text"
  }
}

run "role_may_only_write_its_own_logs" {
  command = apply # mocked: the policy needs the log group ARN, known only after apply
  module { source = "./modules/lambda" }

  assert {
    condition     = aws_iam_role.this.name == "engapp-lambda-ai-proxy"
    error_message = "Role must be engapp-lambda-<name> (the apply role may only manage these)"
  }
  assert {
    condition     = jsondecode(aws_iam_role.this.assume_role_policy).Statement[0].Principal.Service == "lambda.amazonaws.com"
    error_message = "Only Lambda may assume the role"
  }
  assert {
    condition = alltrue([for action in jsondecode(aws_iam_role_policy.logs.policy).Statement[0].Action :
    contains(["logs:CreateLogStream", "logs:PutLogEvents"], action)])
    error_message = "The role may only write log events"
  }
}
