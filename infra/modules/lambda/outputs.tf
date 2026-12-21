output "function_name" {
  value = aws_lambda_function.this.function_name
}

output "url" {
  value = aws_lambda_function_url.this.function_url
}

output "log_group_name" {
  value = aws_cloudwatch_log_group.this.name
}

output "role_name" {
  description = "For later stories to attach DynamoDB and Parameter Store access."
  value       = aws_iam_role.this.name
}

output "environment" {
  value = aws_lambda_function.this.environment[0].variables
}

output "reserved_concurrency" {
  value = aws_lambda_function.this.reserved_concurrent_executions
}
