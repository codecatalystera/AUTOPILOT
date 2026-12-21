# AUTOPILOT QA — CODE CATALYST

AI-assisted software quality workspace with a Groq-powered QA assistant, test generation, bug intelligence, and a Hindsight-oriented memory workflow.

## Stack

- React 19 + TypeScript + Vite
- Express application server with SQLite-backed authentication and audit data
- Groq Chat Completions (`GROQ_MODEL`, default `openai/gpt-oss-120b`)
- Groq Whisper (`whisper-large-v3-turbo`) for recorded bug-report transcription
- WebSocket status events

## Local setup

1. Install Node.js 22.5 or newer (the frontend uses the built-in `node:sqlite` module).
2. Run `npm install`.
3. Copy `.env.example` to `.env` and configure `GROQ_API_KEY`, `AUTH_SESSION_SECRET`, authentication/admin settings, `AUTOPILOT_BACKEND_URL`, and `AUTOPILOT_INTERNAL_API_KEY`. The internal key must match the backend service. Hindsight provider credentials belong only in `backend/.env`. Never commit `.env`.
4. Run `npm run dev`. The application listens on port 3000 by default.
5. Run `npm run lint` and `npm run build` before deployment.

## AI endpoints

The Express server exposes `/api/ai/agent`, `/api/ai/diagnose`, `/api/ai/generate-tests`, `/api/ai/root-cause`, and `/api/ai/transcribe`. Text analysis uses Groq Chat Completions and audio transcription uses Groq Whisper. API keys remain server-side.

## Important integration boundaries

- AI-generated findings are hypotheses for developer review, not proof of defects in a running application.
- AI-generated test cases are suggestions until a real runner executes their explicit API request plans.
- The API runner executes declarative GET/POST requests only. It never evaluates uploaded source code, shell commands, JavaScript, or model-generated scripts.
- Runner requests use only the server-configured `QA_RUNNER_TARGET_URL` and comma-separated `QA_RUNNER_ALLOWED_PATH_PREFIXES`. Client requests cannot supply a hostname or override the allowlist. Redirects are not followed, request/response bodies are size-limited, runs are rate-limited, and results are scoped to the authenticated user and project.
- Configure the runner against an isolated STAGING target only. Do not aim SQL-injection or rate-limit tests at production accounts or production data. AI plans must include an explicit relative endpoint, HTTP method, request fields, and expected status; the model is instructed to leave `executionPlan` null rather than invent missing API details.
- Keep test credentials server-side as `QA_RUNNER_SECRET_<NAME>` variables. Reference them in a request plan with placeholders such as `{{secret:LOGIN_USERNAME}}` and `{{secret:LOGIN_PASSWORD}}`; values are substituted server-side and are not included in runner logs or result records. Do not put actual passwords, tokens, or keys in the prompt.
- Completed, failed, timed-out, and blocked execution records are stored in the frontend SQLite database and shown in Test History. Attach a Render persistent disk and set `AUTOPILOT_DATA_DIR` to retain that history across redeploys.
- Hindsight Retain, Recall, and Reflect use authenticated server-to-server workspace routes. Confirmed memories are retained remotely first; the browser copy is only a local mirror. AI assistant, test generation, diagnosis, and root-cause requests include scoped remote recall when Hindsight is configured.
- Configure HTTPS, a strong unique `AUTH_SESSION_SECRET`, a strong `ADMIN_TEAM_CODE`, `ADMIN_TEAM_COLOR_ANSWER`, TOTP, OAuth callback URLs, and persistent database storage before public deployment.

Email/password registrations require a configured Resend provider (`RESEND_API_KEY` and `EMAIL_FROM`) so verification links can be delivered. Google OAuth can be used when the provider confirms the user's email address.

## Generated API test execution

The authenticated `POST /api/runner/execute` route accepts up to five selected cases. Each executable case contains a declarative `executionPlan.requests` array (1–8 sequential requests per case). Supported methods are GET and POST. Assertions can check the HTTP status and a simple JSON path using `equals`, `contains`, or `exists`.

The Test Generator provides two isolated target profiles:

- **Internal** — AUTOPILOT QA's own isolated staging deployment.
- **External** — a separately pre-approved external API staging deployment.

Configure each profile independently on the frontend server. The browser may select a profile, but cannot submit a hostname, change its allowlist, or access the other profile's secrets.

```dotenv
QA_RUNNER_INTERNAL_TARGET_URL="https://autopilot-qa-api-staging.onrender.com"
QA_RUNNER_INTERNAL_ALLOWED_PATH_PREFIXES="/api/health,/api/ai/analyze,/api/memory/workspace/status"
QA_RUNNER_INTERNAL_SECRET_LOGIN_USERNAME="internal-staging-user"
QA_RUNNER_INTERNAL_SECRET_LOGIN_PASSWORD="internal-staging-password"
QA_RUNNER_INTERNAL_SECRET_BACKEND_API_KEY="same-value-as-staging-backend-AUTOPILOT_INTERNAL_API_KEY"

QA_RUNNER_EXTERNAL_TARGET_URL="https://partner-api-staging.example"
QA_RUNNER_EXTERNAL_ALLOWED_PATH_PREFIXES="/v2/auth,/v2/health"
QA_RUNNER_EXTERNAL_SECRET_LOGIN_USERNAME="external-staging-user"
QA_RUNNER_EXTERNAL_SECRET_LOGIN_PASSWORD="external-staging-password"
```

Targets must be HTTPS origins with no path, query, or embedded credentials in production. Allowed paths are exact prefixes; all other paths are blocked before a network request. Credentials stay server-side and must be referenced in plans as `{{secret:NAME}}`. Internal profile secrets use only the `QA_RUNNER_INTERNAL_SECRET_*` namespace; external profile secrets use `QA_RUNNER_EXTERNAL_SECRET_*` (legacy `QA_RUNNER_SECRET_*` variables remain external-only for compatibility). No user-supplied target URL is accepted.

The runner executes declarative HTTP requests only; it does not execute submitted source code, shell commands, or model-generated scripts. Missing target configuration, allowlists, request contracts, or secrets produce **Blocked**, never a fabricated pass. Rate-limit, SQL-injection, and other destructive or negative security cases must run only against disposable staging accounts and data.

The runner records attempts in SQLite `test_runs`; history is scoped to the authenticated user and project. The current Render Free service does not provide persistent disks, so durable history still requires a persistent storage migration or a supported persistent-disk deployment.

Run automated checks with `npm run test:runner`; the full frontend test suite is `npm test`.

## Environment variables

See `.env.example` for Groq, Hindsight, OAuth, email, and administrator settings.


## Persistent storage on Render

For durable SQLite accounts and authentication state, attach a persistent disk to the frontend service (for example mounted at `/var/data`) and set `AUTOPILOT_DATA_DIR=/var/data`. Render Free web services do not support persistent disks; without one, local SQLite and auth-state files may be lost on redeploy or restart.
