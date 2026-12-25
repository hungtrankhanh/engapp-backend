variable "name" {
  description = "Short name; resources are called engapp-<name> (function) and engapp-lambda-<name> (role)."
  type        = string
}

variable "source_dir" {
  description = "Folder with the built index.mjs (backend/dist/<lambda>)."
  type        = string
}

variable "timeout_seconds" {
  description = "Longest a request may run."
  type        = number
}

variable "memory_mb" {
  description = "Memory (and with it CPU)."
  type        = number
  default     = 256
}

variable "environment" {
  description = "Extra environment variables (names of parameters, never their values)."
  type        = map(string)
  default     = {}
}

variable "log_level" {
  description = "Application log level (LOG_LEVEL)."
  type        = string
}

variable "log_retention_days" {
  description = "How long CloudWatch keeps the logs."
  type        = number
}

variable "reserved_concurrency" {
  description = "Most copies that may run at once; -1 means no reservation."
  type        = number
  default     = -1
}
