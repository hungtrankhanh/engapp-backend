# Admin sign-in: one Cognito user (the owner), password plus authenticator-app MFA, Cognito's hosted
# sign-in page with the code flow and PKCE; and the admin Lambda that serves the page and its API.
locals {
  cognito_domain = "https://${var.cognito_domain_prefix}.auth.${var.aws_region}.amazoncognito.com"
  admin_config   = "/engapp/admin/config"
}

module "admin" {
  source          = "./modules/lambda"
  name            = "admin"
  source_dir      = "${path.module}/../backend/dist/admin"
  timeout_seconds = 10
  environment = {
    ADMIN_CONFIG_PARAMETER = local.admin_config
    TESTERS_TABLE          = aws_dynamodb_table.testers.name
    ALLOWED_MODELS         = jsonencode(var.allowed_models)
    DEFAULT_DAILY_LIMIT    = tostring(var.default_daily_limit)
    DEFAULT_MONTHLY_LIMIT  = tostring(var.default_monthly_limit)
  }
  log_level          = var.log_level
  log_retention_days = var.log_retention_days
}

resource "aws_cognito_user_pool" "admin" {
  name                = "engapp-admin"
  user_pool_tier      = "LITE"
  deletion_protection = "ACTIVE"
  mfa_configuration   = "ON"

  software_token_mfa_configuration {
    enabled = true
  }

  admin_create_user_config {
    allow_admin_create_user_only = true
    invite_message_template {
      email_subject = "EngApp admin: your temporary password"
      email_message = "Sign in to the EngApp admin page at ${module.admin.url} with the username {username} and the temporary password {####}. You will set a new password and an authenticator app."
      sms_message   = "EngApp admin: username {username}, temporary password {####}"
    }
  }

  password_policy {
    minimum_length                   = 14
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = false
    temporary_password_validity_days = 7
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  auto_verified_attributes = ["email"]

  username_configuration {
    case_sensitive = false
  }
}

# The owner. Cognito emails the temporary password on create; the first sign-in sets a new one and MFA.
resource "aws_cognito_user" "admin" {
  user_pool_id             = aws_cognito_user_pool.admin.id
  username                 = var.admin_email
  desired_delivery_mediums = ["EMAIL"]
  attributes = {
    email          = var.admin_email
    email_verified = "true"
  }
}

resource "aws_cognito_user_pool_domain" "admin" {
  domain                = var.cognito_domain_prefix
  user_pool_id          = aws_cognito_user_pool.admin.id
  managed_login_version = 1 # the classic hosted page, included in the Lite tier
}

resource "aws_cognito_user_pool_client" "admin" {
  name                                 = "engapp-admin-page"
  user_pool_id                         = aws_cognito_user_pool.admin.id
  generate_secret                      = false # a browser can't keep a secret; PKCE protects the code
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email"]
  supported_identity_providers         = ["COGNITO"]
  callback_urls                        = [module.admin.url]
  logout_urls                          = [module.admin.url]
  explicit_auth_flows                  = ["ALLOW_USER_SRP_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors        = "ENABLED"
  enable_token_revocation              = true
  access_token_validity                = 1
  id_token_validity                    = 1
  refresh_token_validity               = 12

  token_validity_units {
    access_token  = "hours"
    id_token      = "hours"
    refresh_token = "hours"
  }
}

# The page's settings. The app client needs the Lambda's URL, so the Lambda can't take the client ID
# as an environment variable (a dependency loop); it reads this parameter instead. Nothing here is secret.
resource "aws_ssm_parameter" "admin_config" {
  name = local.admin_config
  type = "String"
  value = jsonencode({
    userPoolId = aws_cognito_user_pool.admin.id
    clientId   = aws_cognito_user_pool_client.admin.id
    domain     = local.cognito_domain
    region     = var.aws_region
  })
}

resource "aws_iam_role_policy" "admin_config" {
  name = "read-admin-config"
  role = module.admin.role_name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "ssm:GetParameter"
      Resource = aws_ssm_parameter.admin_config.arn
    }]
  })
}

resource "aws_iam_role_policy" "admin_testers" {
  name = "manage-testers"
  role = module.admin.role_name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem",
        "dynamodb:Query", "dynamodb:Scan", "dynamodb:BatchWriteItem",
      ]
      Resource = aws_dynamodb_table.testers.arn
    }]
  })
}

# The AI keys: the admin Lambda writes them and lists their metadata, and may never read a value.
resource "aws_iam_role_policy" "admin_keys" {
  name = "write-ai-keys"
  role = module.admin.role_name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "ssm:PutParameter"
        Resource = "arn:aws:ssm:${var.aws_region}:${var.aws_account_id}:parameter/engapp/keys/*"
      },
      {
        Effect   = "Allow"
        Action   = "ssm:DescribeParameters" # no resource-level permissions; returns names and dates only
        Resource = "*"
      },
      {
        Effect   = "Deny"
        Action   = ["ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath", "ssm:GetParameterHistory"]
        Resource = "arn:aws:ssm:${var.aws_region}:${var.aws_account_id}:parameter/engapp/keys/*"
      },
    ]
  })
}
