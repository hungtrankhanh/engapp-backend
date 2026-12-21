output "ai_proxy_url" {
  description = "Base URL of the ai-proxy (the app's server address; GET /health answers ok)."
  value       = module.ai_proxy.url
}

output "admin_url" {
  description = "The admin page (sign in with admin_email, password and authenticator code)."
  value       = module.admin.url
}
