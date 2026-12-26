# Backlog

Build order for the EngApp backend. One story at a time: plan, tests first (red), least code (green), tidy. Design: [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md).

Three more stories change the iPhone app and live in the EngApp repository: **BE-08** (connect to the server in Settings, after BE-05) and **BE-09** (AI calls through the server with on-device fallback, after BE-06 and BE-07), which BE-10 needs, and **BE-13** (follow the server's choice of AI, after BE-12).

## Testers (11 stories here, 17 days)

| # | Story | Title | Days | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | [BE-01](BE-01-terraform-foundation-and-deploy-pipeline.md) | Terraform foundation and deploy pipeline | 2 | None | Green |
| 2 | [BE-02](BE-02-admin-sign-in-with-cognito-and-admin-page-shell.md) | Admin sign-in with Cognito and the admin page shell | 2 | BE-01 | Green |
| 3 | [BE-03](BE-03-admin-create-and-manage-testers.md) | Admin: create and manage testers | 2 | BE-02 | Green |
| 4 | [BE-04](BE-04-admin-set-the-ai-keys.md) | Admin: set the AI keys | 1 | BE-02 | Green |
| 5 | [BE-05](BE-05-tester-sign-in-and-tokens.md) | Tester sign-in and tokens | 2 | BE-01, BE-03 | Green |
| 6 | [BE-06](BE-06-ai-proxy-forward-gemini-claude-openai-with-streaming.md) | AI proxy: forward Gemini, Claude and OpenAI calls with streaming | 3 | BE-04, BE-05 | Green |
| 7 | [BE-07](BE-07-per-tester-limits-and-usage.md) | Per-tester limits and usage | 1 | BE-03, BE-06 | Green |
| 8 | [BE-10](BE-10-go-live-with-testers.md) | Go live with testers | 1 | BE-07; app stories BE-08 and BE-09 in the EngApp repository | Blocked |
| 9 | [BE-11](BE-11-admin-choose-the-model-for-each-ai.md) | Admin: choose the model for each AI | 1 | BE-04, BE-06 | Green |
| 10 | [BE-12](BE-12-admin-choose-which-ais-each-tester-can-use.md) | Admin: choose which AIs each tester can use | 1 | BE-03, BE-07 | Green |
| 11 | [BE-14](BE-14-admin-set-each-testers-password.md) | Admin: set each tester's password | 1 | BE-03 | Green |

## In the EngApp repository

| Story | Title | Days | Depends on |
| --- | --- | --- | --- |
| BE-08 | App: connect to the EngApp server in Settings | 2 | BE-05 |
| BE-09 | App: AI calls through the server, with on-device fallback | 2 | BE-06, BE-07, BE-08 |
| BE-13 | App: follow the server's choice of AI | 2 | BE-12, BE-09 |
