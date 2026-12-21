# One-time setup, applied by the owner from the Mac (docs/DEPLOYMENT.md §2): the remote state bucket,
# GitHub's OIDC identity provider, and two roles GitHub Actions assumes without stored AWS keys.
provider "aws" {
  region              = var.aws_region
  allowed_account_ids = [var.aws_account_id]

  default_tags {
    tags = {
      project    = "engapp"
      managed-by = "terraform-bootstrap"
    }
  }
}

locals {
  github_oidc_host = "token.actions.githubusercontent.com"
  account          = var.aws_account_id
  region           = var.aws_region

  # Who may assume a role: this repository only, and only from the given context.
  trust = { for name, subject in {
    plan  = "repo:${var.github_repository}:pull_request"
    apply = "repo:${var.github_repository}:ref:refs/heads/main"
    } : name => jsonencode({
      Version = "2012-10-17"
      Statement = [{
        Effect    = "Allow"
        Principal = { Federated = aws_iam_openid_connect_provider.github.arn }
        Action    = "sts:AssumeRoleWithWebIdentity"
        Condition = {
          StringEquals = {
            "${local.github_oidc_host}:aud" = "sts.amazonaws.com"
            "${local.github_oidc_host}:sub" = subject
          }
        }
      }]
  }) }

  # AI keys are never readable by a deploy role, even though ReadOnlyAccess could read parameters.
  deny_secrets = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Deny"
      Action = ["ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath", "ssm:GetParameterHistory"]
      Resource = [
        "arn:aws:ssm:${local.region}:${local.account}:parameter/engapp/keys/*",
        "arn:aws:ssm:${local.region}:${local.account}:parameter/engapp/token-signing-key",
      ]
    }]
  })
}

# --- Terraform state -----------------------------------------------------------------------------

resource "aws_s3_bucket" "state" {
  bucket = var.state_bucket_name
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_ownership_controls" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_policy" "state" {
  bucket = aws_s3_bucket.state.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "TlsOnly"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
  depends_on = [aws_s3_bucket_public_access_block.state]
}

# --- GitHub Actions identity -------------------------------------------------------------------------

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://${local.github_oidc_host}"
  client_id_list = ["sts.amazonaws.com"]
}

# Pull requests: read everything, change nothing (plans run with -lock=false).
resource "aws_iam_role" "plan" {
  name                 = "engapp-github-plan"
  assume_role_policy   = local.trust["plan"]
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "plan_read" {
  role       = aws_iam_role.plan.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

resource "aws_iam_role_policy" "plan_deny_secrets" {
  name   = "deny-ai-keys"
  role   = aws_iam_role.plan.id
  policy = local.deny_secrets
}

# main: read everything, change only engapp-* resources and the state file.
resource "aws_iam_role" "apply" {
  name                 = "engapp-github-apply"
  assume_role_policy   = local.trust["apply"]
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "apply_read" {
  role       = aws_iam_role.apply.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

resource "aws_iam_role_policy" "apply_deny_secrets" {
  name   = "deny-ai-keys"
  role   = aws_iam_role.apply.id
  policy = local.deny_secrets
}

# Later stories add key-parameter statements here.
resource "aws_iam_role_policy" "apply" {
  name = "manage-engapp"
  role = aws_iam_role.apply.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "StateList"
        Effect   = "Allow"
        Action   = "s3:ListBucket"
        Resource = aws_s3_bucket.state.arn
      },
      {
        Sid      = "StateReadWrite"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.state.arn}/engapp/*"
      },
      {
        Sid      = "Lambdas"
        Effect   = "Allow"
        Action   = "lambda:*"
        Resource = "arn:aws:lambda:${local.region}:${local.account}:function:engapp-*"
      },
      {
        Sid    = "LambdaRoles"
        Effect = "Allow"
        Action = [
          "iam:CreateRole", "iam:DeleteRole", "iam:UpdateRole", "iam:UpdateAssumeRolePolicy",
          "iam:TagRole", "iam:UntagRole", "iam:PutRolePolicy", "iam:DeleteRolePolicy",
          "iam:AttachRolePolicy", "iam:DetachRolePolicy",
        ]
        Resource = "arn:aws:iam::${local.account}:role/engapp-lambda-*"
      },
      {
        Sid       = "PassLambdaRoles"
        Effect    = "Allow"
        Action    = "iam:PassRole"
        Resource  = "arn:aws:iam::${local.account}:role/engapp-lambda-*"
        Condition = { StringEquals = { "iam:PassedToService" = "lambda.amazonaws.com" } }
      },
      {
        Sid    = "LogGroups"
        Effect = "Allow"
        Action = [
          "logs:CreateLogGroup", "logs:DeleteLogGroup", "logs:PutRetentionPolicy", "logs:DeleteRetentionPolicy",
          "logs:TagResource", "logs:UntagResource", "logs:TagLogGroup", "logs:UntagLogGroup",
        ]
        Resource = [
          "arn:aws:logs:${local.region}:${local.account}:log-group:/aws/lambda/engapp-*",
          "arn:aws:logs:${local.region}:${local.account}:log-group:/aws/lambda/engapp-*:*",
        ]
      },
      {
        Sid      = "Tables"
        Effect   = "Allow"
        Action   = "dynamodb:*"
        Resource = "arn:aws:dynamodb:${local.region}:${local.account}:table/engapp-*"
      },
      {
        Sid       = "Cognito" # user pools have generated IDs; this account and region only
        Effect    = "Allow"
        Action    = "cognito-idp:*"
        Resource  = "*"
        Condition = { StringEquals = { "aws:RequestedRegion" = local.region } }
      },
      {
        Sid    = "AdminParameters"
        Effect = "Allow"
        Action = [
          "ssm:PutParameter", "ssm:DeleteParameter", "ssm:AddTagsToResource", "ssm:RemoveTagsFromResource",
        ]
        Resource = "arn:aws:ssm:${local.region}:${local.account}:parameter/engapp/admin/*"
      },
      {
        Sid      = "SavedQueries" # no resource-level permissions for query definitions
        Effect   = "Allow"
        Action   = ["logs:PutQueryDefinition", "logs:DeleteQueryDefinition"]
        Resource = "*"
      },
    ]
  })
}
