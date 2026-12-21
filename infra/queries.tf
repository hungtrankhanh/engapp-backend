# Saved Logs Insights queries (docs/LOGGING.md §5), each over both Lambdas' logs.
locals {
  log_groups = [module.ai_proxy.log_group_name, module.admin.log_group_name]

  queries = {
    "one-request"      = <<-Q
      fields @timestamp, service, level, event, tester, admin, provider, model, status, upstreamStatus, reason, durationMs, error.message
      | filter requestId = "PASTE-REQUEST-ID"
      | sort @timestamp asc
    Q
    "errors-24h"       = <<-Q
      fields @timestamp, service, event, requestId, tester, provider, status, reason, error.name, error.message
      | filter level = "ERROR"
      | sort @timestamp desc
    Q
    "tester-activity"  = <<-Q
      fields @timestamp, event, provider, model, stream, status, reason, durationMs, requestId
      | filter tester = "PASTE-TESTER"
      | sort @timestamp desc
    Q
    "refusals"         = <<-Q
      filter event in ["ai.refused", "admin.denied", "login.failed"]
      | stats count(*) as refusals by event, reason, tester
      | sort refusals desc
    Q
    "slow-replies"     = <<-Q
      fields @timestamp, tester, provider, model, durationMs, firstByteMs, coldStart, requestId
      | filter event = "ai.response" and durationMs > 20000
      | sort durationMs desc
    Q
    "admin-audit"      = <<-Q
      fields @timestamp, event, admin, target, requestId
      | filter event like /^admin\./ and event != "admin.denied"
      | sort @timestamp desc
    Q
    "sign-in-failures" = <<-Q
      filter event in ["login.failed", "login.locked"]
      | stats count(*) as failures, latest(@timestamp) as last by tester, reason
      | sort failures desc
    Q
  }
}

resource "aws_cloudwatch_query_definition" "this" {
  for_each        = local.queries
  name            = "engapp/${each.key}"
  log_group_names = local.log_groups
  query_string    = each.value
}
