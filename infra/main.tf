module "ai_proxy" {
  source               = "./modules/lambda"
  name                 = "ai-proxy"
  source_dir           = "${path.module}/../backend/dist/proxy"
  invoke_mode          = "RESPONSE_STREAM"
  timeout_seconds      = 60
  log_level            = var.log_level
  log_retention_days   = var.log_retention_days
  reserved_concurrency = var.ai_proxy_reserved_concurrency
  environment = {
    TESTERS_TABLE         = aws_dynamodb_table.testers.name
    SIGNING_KEY_PARAMETER = local.signing_key_parameter
    ALLOWED_MODELS        = jsonencode(var.allowed_models)
    DEFAULT_DAILY_LIMIT   = tostring(var.default_daily_limit)
    DEFAULT_MONTHLY_LIMIT = tostring(var.default_monthly_limit)
  }
}

locals {
  # Created by the proxy on first use (BE-05), so its value is never in Terraform state.
  signing_key_parameter = "/engapp/token-signing-key"
}

resource "aws_iam_role_policy" "proxy_testers" {
  name = "sign-in-testers"
  role = module.ai_proxy.role_name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
      Resource = aws_dynamodb_table.testers.arn
    }]
  })
}

resource "aws_iam_role_policy" "proxy_signing_key" {
  name = "token-signing-key"
  role = module.ai_proxy.role_name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["ssm:GetParameter", "ssm:PutParameter"]
      Resource = "arn:aws:ssm:${var.aws_region}:${var.aws_account_id}:parameter${local.signing_key_parameter}"
    }]
  })
}

resource "aws_iam_role_policy" "proxy_keys" {
  name = "read-ai-keys"
  role = module.ai_proxy.role_name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "ssm:GetParameter"
      Resource = "arn:aws:ssm:${var.aws_region}:${var.aws_account_id}:parameter/engapp/keys/*"
    }]
  })
}
