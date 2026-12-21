output "ai_proxy_url" {
  description = "Base URL of the ai-proxy (the app's server address; GET /health answers ok)."
  value       = module.ai_proxy.url
}
