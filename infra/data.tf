# Testers and their usage counts (docs/ARCHITECTURE.md §5). On-demand: a few testers cost cents.
resource "aws_dynamodb_table" "testers" {
  name                        = "engapp-testers"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "pk"
  range_key                   = "sk"
  deletion_protection_enabled = true

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  # DAY# and MONTH# usage items carry expiresAt and are removed by DynamoDB when it passes.
  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }
}
