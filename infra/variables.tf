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
