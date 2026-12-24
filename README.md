# EngApp backend

The AWS backend that lets testers use online AI in the EngApp iPhone and iPad app without their own API key.

- The owner creates each tester's **username and password** in a small web admin page.
- The app signs in once, then sends its AI calls here. The backend adds the provider key and forwards them to **Gemini, Claude or OpenAI**, streaming the reply back.
- Keys never leave AWS. Each tester has daily and monthly limits.
- AWS cost for a few testers: about **$0 a month**. The AI providers' charges are the real cost.

```mermaid
flowchart LR
    App["EngApp (tester)"] -- "sign in, AI calls" --> Proxy["Lambda ai-proxy"]
    Proxy -- "with the key" --> AI["Gemini / Claude / OpenAI"]
    Browser["Owner's browser"] -- "Cognito + MFA" --> Admin["Lambda admin"]
    Proxy --- DDB[("DynamoDB: testers, usage")]
    Admin --- DDB
    Proxy --- SSM[("Parameter Store: keys")]
    Admin --- SSM
```

## Documents

| Document | What's in it |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Glossary, components, IAM, API, data model, security, cost, layout, tools, decisions log |
| [docs/SEQUENCES.md](docs/SEQUENCES.md) | Every flow as a sequence diagram: set-up, deploys, admin sign-in, testers, keys, app sign-in, streaming, limits, expired tokens |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | One-time bootstrap, deploying, everyday operations, troubleshooting |
| [docs/CODE-GUIDE.md](docs/CODE-GUIDE.md) | Every file and function of the code, what it does and why |
| [docs/CODE-SEQUENCES.md](docs/CODE-SEQUENCES.md) | 30 sequence diagrams through the real files and functions, one per workflow |
| [docs/LOGGING.md](docs/LOGGING.md) | Log format, events, request IDs, saved queries: how to investigate a problem |
| [stories/BACKLOG.md](stories/BACKLOG.md) | The stories in build order |
| [plans/PROGRESS.md](plans/PROGRESS.md) | What is built |
| [CLAUDE.md](CLAUDE.md) | Rules for AI coding agents working here |

## Repository layout

```
backend/     Lambda code (TypeScript, Node.js 24): ai-proxy and admin
infra/       Terraform for every AWS resource; infra/bootstrap/ runs once
scripts/     smoke.sh: end-to-end check of a deployed backend (docs/DEPLOYMENT.md §4)
.github/     tests on pull requests (no AWS access)
docs/        architecture, sequences, deployment, logging
stories/     backlog and one file per story
plans/       one plan per story, PROGRESS.md
```

## Working on it

- Everything in AWS comes from `infra/`. Change the code, then run `terraform apply` from the Mac ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) §3). Never change resources in the AWS console.
- Tests: `cd backend && npm ci && npm test` (no AWS account or AI key needed).
- First deployment and AWS values: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Until the owner provides the account, the values are placeholders.

## Status

Designed 2026-12-21. Code starts with story BE-01. The app side (Settings and the server provider) is built in the EngApp repository as BE-08 and BE-09.
