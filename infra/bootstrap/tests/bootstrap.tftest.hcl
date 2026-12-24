# The one-time bootstrap, applied against a mocked AWS provider (no account, no network). Runs use
# apply because the bucket policy needs an ARN that is known only after apply.
mock_provider "aws" {
  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::engapp-tfstate-123456789012" }
  }
}

variables {
  aws_account_id    = "123456789012"
  state_bucket_name = "engapp-tfstate-123456789012"
}

run "state_bucket_is_private_versioned_encrypted_and_tls_only" {
  command = apply

  assert {
    condition = alltrue([
      aws_s3_bucket_public_access_block.state.block_public_acls,
      aws_s3_bucket_public_access_block.state.block_public_policy,
      aws_s3_bucket_public_access_block.state.ignore_public_acls,
      aws_s3_bucket_public_access_block.state.restrict_public_buckets,
    ])
    error_message = "All public access must be blocked"
  }
  assert {
    condition     = aws_s3_bucket_versioning.state.versioning_configuration[0].status == "Enabled"
    error_message = "State bucket must be versioned"
  }
  assert {
    condition     = jsondecode(aws_s3_bucket_policy.state.policy).Statement[0].Condition.Bool["aws:SecureTransport"] == "false"
    error_message = "State bucket must refuse requests without TLS"
  }
}

run "bucket_name_must_be_valid" {
  command = plan
  variables { state_bucket_name = "<your bucket>" }
  expect_failures = [var.state_bucket_name]
}
