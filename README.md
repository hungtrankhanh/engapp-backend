# EngApp backend

The AWS backend that lets testers use online AI in the EngApp iPhone and iPad app without their own API key. The owner creates each tester's username and password in a small admin page; the app sends AI calls here, and this backend adds the provider key and forwards them to Gemini, Claude or OpenAI. Keys never leave AWS.

- `backend/`: Lambda code (TypeScript, Node.js): `ai-proxy` (tester sign-in, AI forwarding with streaming, limits) and `admin` (admin page, testers, keys)
- `infra/`: Terraform for every AWS resource. Nothing is set up by hand in the AWS console.
- `.github/workflows/`: tests and `terraform plan` on pull requests, `terraform apply` on `main`

Design, diagrams and stories live with the app, in the EngApp repository: `docs/BACKEND.md` and `stories/13-backend/` (BE-01 to BE-07 are built here; BE-08 and BE-09 change the app).

Status: repository created 2026-12-21; code starts with BE-01.
