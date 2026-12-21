module "ai_proxy" {
  source             = "./modules/lambda"
  name               = "ai-proxy"
  source_dir         = "${path.module}/../backend/dist/proxy"
  invoke_mode        = "RESPONSE_STREAM"
  timeout_seconds    = 60
  log_level          = var.log_level
  log_retention_days = var.log_retention_days
}
