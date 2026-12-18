# AUTOPILOT QA Backend

Node.js 20+ and Express API service for AUTOPILOT QA.

## Setup

```bash
cd backend
npm install
cp .env.example .env
```

Set your provider credentials in the local `.env` file. Never commit that file or expose provider keys in frontend code.

## Configuration

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port (default: `5000`) |
| `AUTOPILOT_INTERNAL_API_KEY` | Shared server-to-server secret required by every AI and Hindsight route; configure the same value on the frontend service |
| `NODE_ENV` | Set to `production` in production |
| `GROQ_API_KEY` | Groq inference API key |
| `GROQ_MODEL` | Groq model (default: `openai/gpt-oss-120b`) |
| `HINDSIGHT_API_KEY` | Hindsight API key |
| `HINDSIGHT_BASE_URL` | Hindsight API URL (default: `https://api.hindsight.ai`) |
| `HINDSIGHT_BANK_ID` | Shared AUTOPILOT QA memory bank (default: `autopilot-qa`) |
| `HINDSIGHT_AUTO_MEMORY` | Set to `true` to recall relevant memories before Groq analysis and retain each generated analysis (default: `false`) |

## Run and test

```bash
npm run dev
npm test
```

The API starts at `http://localhost:5000` by default. Except for `GET /api/health`, API routes require the `x-autopilot-internal-key` header to match `AUTOPILOT_INTERNAL_API_KEY`.

## Workspace memory request protection

The per-user workspace retain, recall, and reflect routes share a process-local fixed-window limit of 60 operations per minute. The limiter bounds its client-key table and fails closed if its key budget is exhausted. The in-memory Hindsight bank-readiness cache is an LRU capped at 5,000 entries; eviction only causes a later idempotent bank-existence check and does not delete remote memories. These are per-instance safeguards, not distributed quotas. Use an edge/WAF limit and shared rate-limit storage for multi-instance deployments.

## Endpoints

### Health

`GET /api/health`

Returns the backend health status.

### AI scenario analysis (Groq)

`POST /api/ai/analyze`

Every request must include `x-autopilot-internal-key: <AUTOPILOT_INTERNAL_API_KEY>`.

Request:

```json
{
  "scenario": "Verify that a user can sign in with valid credentials and receives a clear error for an invalid password."
}
```

Returns a structured analysis with a summary, suggested test cases, and potential bugs. The endpoint does not execute the tests; potential bugs are hypotheses until verified.

### Hindsight memory

Create or initialize the configured bank once:

`POST /api/memory/bank`

Store an observation:

`POST /api/memory/retain`

```json
{
  "content": "Login regression: an expired password was accepted.",
  "context": "AUTOPILOT QA regression run",
  "metadata": { "source": "manual-test", "severity": "high" }
}
```

Recall memories:

`POST /api/memory/recall`

```json
{
  "query": "Have we seen expired-password login failures before?",
  "maxTokens": 2048
}
```

`maxTokens` is an optional Hindsight recall token budget (256–8192), not a result-count limit.

Generate an answer grounded in the bank:

`POST /api/memory/reflect`

```json
{
  "query": "Summarize recurring login failures and their known fixes."
}
```

Every Hindsight endpoint requires the `x-autopilot-internal-key` header. All Hindsight calls are server-side. The bank ID is configured on the server and is not client-selectable. Initialize the bank before retain, recall, or reflect operations. Set `HINDSIGHT_AUTO_MEMORY=true` to enable best-effort recall before AI analysis and retention of generated analyses. If Hindsight is unavailable, Groq analysis continues without memory. Only enable this after confirming that scenarios do not contain secrets or sensitive data.

## Security and operational notes

- Keep `.env` out of Git; `.gitignore` excludes dotenv files while allowing `.env.example`.
- Only `GET /api/health` is intended to be publicly reachable. All AI and Hindsight operations require the server-to-server internal API key.
- Keep `AUTOPILOT_INTERNAL_API_KEY` secret and configure the same value on the frontend and backend services. Rotate it if it is exposed.
- The internal key authenticates the frontend service; it does not replace user-level authorization. Per-user memory isolation is enforced by the workspace routes and must be preserved.
- Do not store passwords, API keys, session tokens, or other secrets in retained memories.
