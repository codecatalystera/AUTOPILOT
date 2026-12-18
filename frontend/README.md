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
- AI code review and generated test cases do not execute the submitted application. The isolated test runner endpoint is not implemented yet.
- Submitted source code is analyzed as text; this project does not execute untrusted code in a sandbox.
- Hindsight Retain, Recall, and Reflect use authenticated server-to-server workspace routes. Confirmed memories are retained remotely first; the browser copy is only a local mirror. AI assistant, test generation, diagnosis, and root-cause requests include scoped remote recall when Hindsight is configured.
- Configure HTTPS, a strong unique `AUTH_SESSION_SECRET`, a strong `ADMIN_TEAM_CODE`, `ADMIN_TEAM_COLOR_ANSWER`, TOTP, OAuth callback URLs, and persistent database storage before public deployment.

Email/password registrations require a configured Resend provider (`RESEND_API_KEY` and `EMAIL_FROM`) so verification links can be delivered. Google OAuth can be used when the provider confirms the user's email address.

## Environment variables

See `.env.example` for Groq, Hindsight, OAuth, email, and administrator settings.


## Persistent storage on Render

For durable SQLite accounts and authentication state, attach a persistent disk to the frontend service (for example mounted at `/var/data`) and set `AUTOPILOT_DATA_DIR=/var/data`. Render Free web services do not support persistent disks; without one, local SQLite and auth-state files may be lost on redeploy or restart.
