variable "aws_account_id" {
  description = "The owner's AWS account (12 digits)."
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "aws_account_id must be the 12-digit AWS account ID."
  }
}

variable "aws_region" {
  description = "Region for the state bucket and every resource."
  type        = string
  default     = "ap-southeast-1"
}

variable "github_repository" {
  description = "owner/name of the repository allowed to deploy."
  type        = string
  default     = "hungtrankhanh/engapp-backend"
  validation {
    condition     = can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", var.github_repository))
    error_message = "github_repository must look like owner/name."
  }
}

variable "state_bucket_name" {
  description = "Globally unique S3 bucket name for Terraform state, e.g. engapp-tfstate-<account id>."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$", var.state_bucket_name))
    error_message = "state_bucket_name must be a valid S3 bucket name (lower-case letters, digits, dots, dashes)."
  }
}
