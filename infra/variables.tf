variable "aws_account_id" {
  description = "The owner's AWS account (12 digits). Not a secret; set in terraform.tfvars or TF_VAR_aws_account_id."
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "aws_account_id must be the 12-digit AWS account ID."
  }
}

variable "aws_region" {
  description = "Region for every resource."
  type        = string
  default     = "ap-southeast-1"
}

variable "admin_email" {
  description = "The owner's email: the admin's username; Cognito sends the first temporary password here."
  type        = string
  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.admin_email))
    error_message = "admin_email must be an email address."
  }
}

variable "cognito_domain_prefix" {
  description = "Prefix of the hosted sign-in address <prefix>.auth.<region>.amazoncognito.com; must be unused in the region."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$", var.cognito_domain_prefix)) && length(regexall("aws|amazon|cognito", var.cognito_domain_prefix)) == 0
    error_message = "cognito_domain_prefix: lower-case letters, digits and dashes, without aws, amazon or cognito."
  }
}

variable "log_level" {
  description = "Application log level: DEBUG while investigating, otherwise INFO (docs/LOGGING.md §4)."
  type        = string
  default     = "INFO"
  validation {
    condition     = contains(["DEBUG", "INFO", "WARN", "ERROR"], var.log_level)
    error_message = "log_level must be DEBUG, INFO, WARN or ERROR."
  }
}

variable "log_retention_days" {
  description = "How long CloudWatch keeps the logs."
  type        = number
  default     = 30
  validation {
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365], var.log_retention_days)
    error_message = "log_retention_days must be a CloudWatch retention value (1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180 or 365)."
  }
}

variable "allowed_models" {
  description = "Models the testers' app may use through the proxy, per provider (the app's ModelCatalog)."
  type        = map(list(string))
  default = {
    gemini = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-4-hydrogen"]
    claude = ["claude-haiku-5-5", "claude-sonnet-5-5"]
    openai = ["gpt-6-luna", "gpt-6.1-terra"]
  }
  validation {
    condition     = toset(keys(var.allowed_models)) == toset(["gemini", "claude", "openai"])
    error_message = "allowed_models needs a list for each of gemini, claude and openai (an empty list turns a provider off)."
  }
}

variable "ai_proxy_reserved_concurrency" {
  description = "Most AI calls running at once. -1 (default) reserves none: new AWS accounts have a total of 10 and AWS refuses any reservation that leaves fewer than 10 free. Set it (for example 10) once the account's limit is raised."
  type        = number
  default     = -1
}

variable "default_daily_limit" {
  description = "Requests a tester may make a day (UTC) unless the admin page sets their own."
  type        = number
  default     = 300
  validation {
    condition     = var.default_daily_limit >= 0 && var.default_daily_limit <= 1000000 && floor(var.default_daily_limit) == var.default_daily_limit
    error_message = "default_daily_limit must be a whole number from 0 to 1,000,000."
  }
}

variable "default_monthly_limit" {
  description = "Requests a tester may make a month (UTC) unless the admin page sets their own."
  type        = number
  default     = 3000
  validation {
    condition     = var.default_monthly_limit >= 0 && var.default_monthly_limit <= 1000000 && floor(var.default_monthly_limit) == var.default_monthly_limit
    error_message = "default_monthly_limit must be a whole number from 0 to 1,000,000."
  }
}
