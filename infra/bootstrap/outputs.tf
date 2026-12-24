output "state_bucket" {
  description = "Where infra/ keeps its state: terraform init -backend-config=\"bucket=<this>\"."
  value       = aws_s3_bucket.state.bucket
}
