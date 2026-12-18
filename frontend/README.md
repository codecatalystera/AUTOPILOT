# AUTOPILOT QA — CODE CATALYST

AI-assisted software quality workspace with a Groq-powered QA assistant, test generation, bug intelligence, and a Hindsight-oriented memory workflow.

## Stack

- React 19 + TypeScript + Vite
- Express application server with SQLite-backed authentication and audit data
- Groq Chat Completions (`GROQ_MODEL`, default `openai/gpt-oss-120b`)
- Groq Whisper (`whisper-large-v3-turbo`) for recorded bug-report transcription
- WebSocket status events

## Local setup

1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and configure `GROQ_API_KEY`, `AUTH_SESSION_SECRET`, and the required authentication/admin settings. Never commit `.env`.
4. Run `npm run dev`. The application listens on port 3000 by default.
5. Run `npm run lint` and `npm run build` before deployment.

## AI endpoints

The Express server exposes `/api/ai/agent`, `/api/ai/diagnose`, `/api/ai/generate-tests`, `/api/ai/root-cause`, and `/api/ai/transcribe`. Text analysis uses Groq Chat Completions and audio transcription uses Groq Whisper. API keys remain server-side.

## Important integration boundaries

- AI-generated findings are hypotheses for developer review, not proof of defects in a running application.
- Submitted source code is analyzed as text; this project does not execute untrusted code in a sandbox.
- The current memory center contains workspace-local functionality and telemetry. Do not represent telemetry events as confirmed external Hindsight Retain/Recall operations until the Hindsight API adapter is configured and verified end-to-end.
- Configure HTTPS, a strong unique `AUTH_SESSION_SECRET`, a strong `ADMIN_TEAM_CODE`, `ADMIN_TEAM_COLOR_ANSWER`, TOTP, OAuth callback URLs, and persistent database storage before public deployment.

Email/password registrations require a configured Resend provider (`RESEND_API_KEY` and `EMAIL_FROM`) so verification links can be delivered. Google OAuth can be used when the provider confirms the user's email address.

## Environment variables

See `.env.example` for Groq, Hindsight, OAuth, email, and administrator settings.

## Persistent storage on Render

For durable SQLite accounts and authentication state, attach a persistent disk to the frontend service (for example mounted at `/var/data`) and set `AUTOPILOT_DATA_DIR=/var/data`. Render Free web services do not support persistent disks; without one, local SQLite and auth-state files may be lost on redeploy or restart.
